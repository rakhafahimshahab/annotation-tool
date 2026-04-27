import os
import json
import uuid
import sqlite3
from datetime import datetime, timedelta
from typing import Optional, List

from fastapi import FastAPI, HTTPException, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse, FileResponse
from pydantic import BaseModel
import httpx
from dotenv import load_dotenv

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_KEY = os.getenv("SUPABASE_SERVICE_KEY", "")
DB_PATH = os.getenv("DB_PATH", "./annotations.db")
UPLOAD_DIR = os.getenv("UPLOAD_DIR", "./local_uploads")

os.makedirs(UPLOAD_DIR, exist_ok=True)

app = FastAPI(title="annotation-server")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3001", "http://localhost:5174"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── SQLite init ───────────────────────────────────────────────────────────────

def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS annotation_edits (
                id          TEXT PRIMARY KEY,
                frame_id    TEXT NOT NULL,
                upload_id   TEXT NOT NULL,
                detection_id TEXT,
                action      TEXT NOT NULL,
                label       TEXT,
                score       REAL,
                bbox        TEXT,
                created_at  TEXT DEFAULT (datetime('now')),
                updated_at  TEXT DEFAULT (datetime('now'))
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ae_frame ON annotation_edits(frame_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ae_upload ON annotation_edits(upload_id)")

        conn.execute("""
            CREATE TABLE IF NOT EXISTS local_uploads (
                id          TEXT PRIMARY KEY,
                name        TEXT,
                frame_count INTEGER DEFAULT 0,
                created_at  TEXT DEFAULT (datetime('now'))
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS local_frames (
                id              TEXT PRIMARY KEY,
                upload_id       TEXT NOT NULL,
                source_filename TEXT,
                image_path      TEXT NOT NULL,
                created_at      TEXT DEFAULT (datetime('now'))
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_lf_upload ON local_frames(upload_id)")

init_db()


# ── Helpers ───────────────────────────────────────────────────────────────────

def _sb_headers() -> dict:
    return {
        "apikey": SUPABASE_SERVICE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_KEY}",
        "Accept": "application/json",
    }

async def sb_get(path: str) -> list:
    url = f"{SUPABASE_URL}/rest/v1/{path}"
    async with httpx.AsyncClient(timeout=30.0) as client:
        r = await client.get(url, headers=_sb_headers())
        if r.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Supabase error {r.status_code}: {r.text[:300]}")
        return r.json()

async def sb_get_all(path: str, page_size: int = 1000) -> list:
    base_headers = {**_sb_headers(), "Prefer": "count=exact"}
    sep = "&" if "?" in path else "?"
    results: list = []
    offset = 0
    async with httpx.AsyncClient(timeout=30.0) as client:
        while True:
            url = f"{SUPABASE_URL}/rest/v1/{path}{sep}limit={page_size}&offset={offset}"
            r = await client.get(url, headers=base_headers)
            if r.status_code >= 400:
                raise HTTPException(status_code=502, detail=f"Supabase error {r.status_code}: {r.text[:300]}")
            page = r.json()
            results.extend(page)
            if len(page) < page_size:
                break
            offset += page_size
    return results

def generate_signed_url(gcs_uri: str) -> str:
    from google.cloud import storage
    parts = gcs_uri.replace("gs://", "").split("/", 1)
    bucket_name, blob_name = parts[0], parts[1]
    client = storage.Client()
    blob = client.bucket(bucket_name).blob(blob_name)
    return blob.generate_signed_url(version="v4", expiration=timedelta(hours=24), method="GET")

def is_local_upload(upload_id: str) -> bool:
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT 1 FROM local_uploads WHERE id=?", (upload_id,)).fetchone()
    return row is not None

def is_local_frame(frame_id: str) -> Optional[str]:
    """Returns image_path if local, else None."""
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT image_path FROM local_frames WHERE id=?", (frame_id,)).fetchone()
    return row[0] if row else None


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/uploads")
async def list_uploads():
    # Local uploads first
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        local_rows = conn.execute(
            "SELECT * FROM local_uploads ORDER BY created_at DESC"
        ).fetchall()

    local = [
        {
            "id": r["id"],
            "upload_type": "local",
            "status": "done",
            "frame_count": r["frame_count"],
            "created_at": r["created_at"],
            "source_filename": r["name"],
            "project_id": None,
            "projects": {"name": r["name"]},
        }
        for r in local_rows
    ]

    # Supabase uploads
    try:
        remote = await sb_get(
            "uploads?select=id,upload_type,status,frame_count,created_at,source_filename,"
            "project_id,projects(name)&order=created_at.desc&limit=200"
        )
    except Exception:
        remote = []

    return local + remote


@app.post("/uploads/local")
async def create_local_upload(files: List[UploadFile] = File(...)):
    if not files:
        raise HTTPException(status_code=400, detail="No files provided")

    # Use the first file's name (without extension) as the upload name, or a timestamp
    upload_name = (
        os.path.splitext(files[0].filename or "")[0]
        if len(files) == 1
        else f"Upload {datetime.utcnow().strftime('%Y-%m-%d %H:%M')}"
    )

    upload_id = str(uuid.uuid4())
    upload_dir = os.path.join(UPLOAD_DIR, upload_id)
    os.makedirs(upload_dir, exist_ok=True)

    frame_rows = []
    for f in files:
        if not f.content_type or not f.content_type.startswith("image/"):
            continue
        frame_id = str(uuid.uuid4())
        filename = f.filename or f"{frame_id}.jpg"
        ext = os.path.splitext(filename)[1].lower() or ".jpg"
        image_path = os.path.join(upload_dir, f"{frame_id}{ext}")
        content = await f.read()
        with open(image_path, "wb") as out:
            out.write(content)
        frame_rows.append((frame_id, upload_id, filename, image_path))

    if not frame_rows:
        raise HTTPException(status_code=400, detail="No valid image files found")

    now = datetime.utcnow().isoformat()
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT INTO local_uploads (id, name, frame_count, created_at) VALUES (?,?,?,?)",
            (upload_id, upload_name, len(frame_rows), now),
        )
        conn.executemany(
            "INSERT INTO local_frames (id, upload_id, source_filename, image_path, created_at) VALUES (?,?,?,?,?)",
            [(fid, uid, fname, ipath, now) for fid, uid, fname, ipath in frame_rows],
        )

    return {"upload_id": upload_id, "frame_count": len(frame_rows), "name": upload_name}


@app.get("/uploads/{upload_id}/frames")
async def get_upload_frames(upload_id: str):
    if is_local_upload(upload_id):
        with sqlite3.connect(DB_PATH) as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(
                "SELECT * FROM local_frames WHERE upload_id=? ORDER BY source_filename, created_at",
                (upload_id,),
            ).fetchall()
        return [
            {
                "id": r["id"],
                "upload_id": upload_id,
                "project_id": None,
                "source_filename": r["source_filename"],
                "frame_gcs_uri": "",
                "status": "done",
                "detections": [],
            }
            for r in rows
        ]

    frames = await sb_get(
        f"frames?upload_id=eq.{upload_id}"
        "&select=id,upload_id,project_id,source_filename,frame_gcs_uri,status"
        "&order=id.asc"
    )
    if not frames:
        return []

    dets = await sb_get_all(
        f"detections?upload_id=eq.{upload_id}"
        "&select=id,frame_id,bbox,label_id,display_label,score,status"
    )

    dets_by_frame: dict[str, list] = {}
    for d in dets:
        dets_by_frame.setdefault(d["frame_id"], []).append(d)

    return [
        {**f, "detections": dets_by_frame.get(f["id"], [])}
        for f in frames
    ]


@app.get("/frames/{frame_id}/image")
async def get_frame_image(frame_id: str):
    local_path = is_local_frame(frame_id)
    if local_path:
        if not os.path.exists(local_path):
            raise HTTPException(status_code=404, detail="Local image file not found")
        return FileResponse(local_path)

    data = await sb_get(f"frames?id=eq.{frame_id}&select=frame_gcs_uri")
    if not data:
        raise HTTPException(status_code=404, detail="Frame not found")
    try:
        url = generate_signed_url(data[0]["frame_gcs_uri"])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"GCS signing failed: {exc}") from exc
    return RedirectResponse(url=url)


@app.get("/frames/{frame_id}/annotations")
def get_frame_annotations(frame_id: str):
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT * FROM annotation_edits WHERE frame_id = ? ORDER BY created_at",
            (frame_id,),
        ).fetchall()
    result = []
    for r in rows:
        row = dict(r)
        if row.get("bbox"):
            row["bbox"] = json.loads(row["bbox"])
        result.append(row)
    return result


class AnnotationEdit(BaseModel):
    frame_id: str
    upload_id: str
    detection_id: Optional[str] = None
    action: str
    label: Optional[str] = None
    score: Optional[float] = None
    bbox: Optional[list] = None


@app.post("/annotations")
def save_annotation(edit: AnnotationEdit):
    annotation_id = str(uuid.uuid4())
    now = datetime.utcnow().isoformat()
    with sqlite3.connect(DB_PATH) as conn:
        if edit.detection_id and edit.action in ("delete", "edit"):
            conn.execute(
                "DELETE FROM annotation_edits WHERE frame_id=? AND detection_id=?",
                (edit.frame_id, edit.detection_id),
            )
        conn.execute(
            """INSERT INTO annotation_edits
               (id, frame_id, upload_id, detection_id, action, label, score, bbox, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (
                annotation_id, edit.frame_id, edit.upload_id,
                edit.detection_id, edit.action,
                edit.label, edit.score,
                json.dumps(edit.bbox) if edit.bbox is not None else None,
                now, now,
            ),
        )
    return {"id": annotation_id, "action": edit.action}


@app.put("/annotations/{annotation_id}")
def update_annotation(annotation_id: str, edit: AnnotationEdit):
    now = datetime.utcnow().isoformat()
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.execute(
            "UPDATE annotation_edits SET action=?, label=?, bbox=?, updated_at=? WHERE id=?",
            (edit.action, edit.label, json.dumps(edit.bbox) if edit.bbox is not None else None, now, annotation_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Annotation not found")
    return {"id": annotation_id}


@app.delete("/annotations/{annotation_id}")
def delete_annotation(annotation_id: str):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM annotation_edits WHERE id=?", (annotation_id,))
    return {"ok": True}


@app.delete("/frames/{frame_id}/annotations")
def restore_frame(frame_id: str):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM annotation_edits WHERE frame_id=?", (frame_id,))
    return {"ok": True}


@app.delete("/uploads/local/{upload_id}")
def delete_local_upload(upload_id: str):
    import shutil
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM annotation_edits WHERE upload_id=?", (upload_id,))
        conn.execute("DELETE FROM local_frames WHERE upload_id=?", (upload_id,))
        conn.execute("DELETE FROM local_uploads WHERE id=?", (upload_id,))
    upload_dir = os.path.join(UPLOAD_DIR, upload_id)
    if os.path.exists(upload_dir):
        shutil.rmtree(upload_dir)
    return {"ok": True}


@app.get("/uploads/{upload_id}/export")
async def export_upload(upload_id: str):
    frames = await sb_get(
        f"frames?upload_id=eq.{upload_id}&select=id,source_filename&order=id.asc"
    )
    dets = await sb_get(
        f"detections?upload_id=eq.{upload_id}&select=id,frame_id,bbox,label_id,display_label,score"
    )
    dets_by_frame: dict[str, list] = {}
    for d in dets:
        dets_by_frame.setdefault(d["frame_id"], []).append(d)

    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        overrides = conn.execute(
            "SELECT * FROM annotation_edits WHERE upload_id=?", (upload_id,)
        ).fetchall()

    del_ids: set[str] = set()
    edit_map: dict[str, dict] = {}
    drawn: list[dict] = []
    for row in overrides:
        r = dict(row)
        if r.get("bbox"):
            r["bbox"] = json.loads(r["bbox"])
        if r["action"] == "delete" and r["detection_id"]:
            del_ids.add(r["detection_id"])
        elif r["action"] == "edit" and r["detection_id"]:
            edit_map[r["detection_id"]] = r
        elif r["action"] == "draw":
            drawn.append(r)

    result = []
    for frame in frames:
        fid = frame["id"]
        final_dets = []
        for d in dets_by_frame.get(fid, []):
            if d["id"] in del_ids:
                continue
            if d["id"] in edit_map:
                ov = edit_map[d["id"]]
                d = {**d, "bbox": ov.get("bbox") or d["bbox"], "display_label": ov.get("label") or d["display_label"]}
            final_dets.append(d)
        for dr in drawn:
            if dr["frame_id"] == fid:
                final_dets.append({
                    "id": dr["id"], "frame_id": fid,
                    "bbox": dr.get("bbox"), "display_label": dr.get("label"),
                    "label_id": dr.get("label", "").lower().replace(" ", "_"),
                    "score": dr.get("score"), "source": "drawn",
                })
        result.append({
            "frame_id": fid,
            "source_filename": frame["source_filename"],
            "detections": final_dets,
        })

    return {"upload_id": upload_id, "frames": result}
