import { useState, useMemo } from 'react'
import type { Frame, AnnotationBox } from '../types'

interface ImgDim { w: number; h: number }

interface Props {
  frames: Frame[]
  boxCache: Record<string, AnnotationBox[]>
  imgDims: Record<string, ImgDim>
  uploadId: string
  exportSelectedIds: Set<string>
  onClose: () => void
}

type Format = 'coco' | 'custom'

function buildCategories(boxes: AnnotationBox[]): { id: number; name: string }[] {
  const names = new Set<string>()
  for (const b of boxes) if (!b.isDeleted) names.add(b.label)
  return [...names].sort().map((name, i) => ({ id: i, name }))
}

function exportCOCO(
  frames: Frame[],
  boxCache: Record<string, AnnotationBox[]>,
  imgDims: Record<string, ImgDim>,
) {
  const allBoxes = frames.flatMap(f => (boxCache[f.id] ?? []).filter(b => !b.isDeleted))
  const categories = buildCategories(allBoxes)
  const catIndex = Object.fromEntries(categories.map(c => [c.name, c.id]))

  const images: object[] = []
  const annotations: object[] = []
  let annId = 0

  for (const frame of frames) {
    const boxes = (boxCache[frame.id] ?? []).filter(b => !b.isDeleted)
    if (!boxes.length) continue

    const dim = imgDims[frame.id]
    images.push({
      id: frame.id,
      file_name: frame.source_filename ?? frame.id,
      width: dim?.w ?? null,
      height: dim?.h ?? null,
      frame_gcs_uri: frame.frame_gcs_uri,
    })

    for (const box of boxes) {
      const [x1, y1, x2, y2] = box.bbox
      const bw = x2 - x1
      const bh = y2 - y1
      annotations.push({
        id: annId++,
        image_id: frame.id,
        category_id: catIndex[box.label] ?? 0,
        bbox: [Math.round(x1), Math.round(y1), Math.round(bw), Math.round(bh)],
        area: Math.round(bw * bh),
        iscrowd: 0,
        score: box.score ?? null,
        source: box.isDrawn ? 'drawn' : 'model',
      })
    }
  }

  return {
    info: {
      description: 'Exported from annotation tool',
      date_created: new Date().toISOString(),
    },
    categories,
    images,
    annotations,
  }
}

function exportCustom(
  frames: Frame[],
  boxCache: Record<string, AnnotationBox[]>,
  imgDims: Record<string, ImgDim>,
) {
  const allBoxes = frames.flatMap(f => (boxCache[f.id] ?? []).filter(b => !b.isDeleted))
  const categories = buildCategories(allBoxes)

  const images = []
  for (const frame of frames) {
    const boxes = (boxCache[frame.id] ?? []).filter(b => !b.isDeleted)
    if (!boxes.length) continue

    const dim = imgDims[frame.id]
    images.push({
      frame_id: frame.id,
      file_name: frame.source_filename ?? frame.id,
      width: dim?.w ?? null,
      height: dim?.h ?? null,
      frame_gcs_uri: frame.frame_gcs_uri,
      annotations: boxes.map(box => {
        const [x1, y1, x2, y2] = box.bbox
        const dim = imgDims[frame.id]
        const norm = dim
          ? {
              x1: x1 / dim.w,
              y1: y1 / dim.h,
              x2: x2 / dim.w,
              y2: y2 / dim.h,
            }
          : null
        return {
          bbox_pixels: [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)],
          bbox_norm: norm ? [+norm.x1.toFixed(6), +norm.y1.toFixed(6), +norm.x2.toFixed(6), +norm.y2.toFixed(6)] : null,
          label: box.label,
          score: box.score ?? null,
          source: box.isDrawn ? 'drawn' : 'model',
          merged_labels: box.mergedLabels.length > 1
            ? box.mergedLabels.map(ml => ({ label: ml.label, score: +ml.score.toFixed(4) }))
            : undefined,
        }
      }),
    })
  }

  return {
    meta: {
      upload_id: frames[0]?.upload_id ?? '',
      export_date: new Date().toISOString(),
      total_images: images.length,
      total_annotations: images.reduce((n, img) => n + img.annotations.length, 0),
      categories,
    },
    images,
  }
}

export function ExportModal({ frames, boxCache, imgDims, uploadId, exportSelectedIds, onClose }: Props) {
  const [format, setFormat] = useState<Format>('coco')
  const [skipEmpty, setSkipEmpty] = useState(true)

  const stats = useMemo(() => {
    let imgs = 0, anns = 0
    const labels = new Set<string>()
    for (const frame of frames) {
      if (!exportSelectedIds.has(frame.id)) continue
      const boxes = (boxCache[frame.id] ?? []).filter(b => !b.isDeleted)
      if (skipEmpty && !boxes.length) continue
      imgs++
      anns += boxes.length
      boxes.forEach(b => labels.add(b.label))
    }
    return { imgs, anns, labels: labels.size }
  }, [frames, boxCache, skipEmpty, exportSelectedIds])

  const missingDims = useMemo(() => {
    return frames.filter(f => {
      if (!exportSelectedIds.has(f.id)) return false
      const boxes = (boxCache[f.id] ?? []).filter(b => !b.isDeleted)
      return boxes.length > 0 && !imgDims[f.id]
    }).length
  }, [frames, boxCache, imgDims, exportSelectedIds])

  const handleDownload = () => {
    const filteredFrames = frames
      .filter(f => exportSelectedIds.has(f.id))
      .filter(f => !skipEmpty || (boxCache[f.id] ?? []).some(b => !b.isDeleted))

    const data = format === 'coco'
      ? exportCOCO(filteredFrames, boxCache, imgDims)
      : exportCustom(filteredFrames, boxCache, imgDims)

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `training_${format}_${uploadId.slice(0, 8)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Export Training Data</span>
          <button className="modal-close" onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <line x1="3" y1="3" x2="13" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
              <line x1="13" y1="3" x2="3" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        <div className="modal-body">
          {/* Format selector */}
          <div className="modal-section">
            <div className="modal-label">FORMAT</div>
            <div className="format-tabs">
              <button
                className={`format-tab${format === 'coco' ? ' active' : ''}`}
                onClick={() => setFormat('coco')}
              >
                <span className="format-tab-name">COCO JSON</span>
                <span className="format-tab-desc">Standard · bbox [x,y,w,h]</span>
              </button>
              <button
                className={`format-tab${format === 'custom' ? ' active' : ''}`}
                onClick={() => setFormat('custom')}
              >
                <span className="format-tab-name">Custom JSON</span>
                <span className="format-tab-desc">pixels + normalized [0–1]</span>
              </button>
            </div>
          </div>

          {/* Options */}
          <div className="modal-section">
            <div className="modal-label">OPTIONS</div>
            <label className="modal-checkbox">
              <input
                type="checkbox"
                checked={skipEmpty}
                onChange={e => setSkipEmpty(e.target.checked)}
              />
              Skip frames with no annotations
            </label>
          </div>

          {/* Stats */}
          <div className="modal-section">
            <div className="modal-label">EXPORT SUMMARY · {exportSelectedIds.size}/{frames.length} frames selected</div>
            <div className="export-stats">
              <div className="export-stat">
                <span className="export-stat-n">{stats.imgs}</span>
                <span className="export-stat-l">images</span>
              </div>
              <div className="export-stat">
                <span className="export-stat-n">{stats.anns}</span>
                <span className="export-stat-l">annotations</span>
              </div>
              <div className="export-stat">
                <span className="export-stat-n">{stats.labels}</span>
                <span className="export-stat-l">categories</span>
              </div>
            </div>
          </div>

          {/* Format description */}
          <div className="modal-section">
            {format === 'coco' ? (
              <div className="format-desc-box">
                <code>annotations[].bbox</code> → <code>[x, y, width, height]</code> in pixels (top-left origin)<br />
                Compatible with: <strong>Detectron2, MMDetection, Ultralytics YOLO (via conversion), COCO API</strong>
                {missingDims > 0 && (
                  <div className="dim-warning">
                    ⚠ {missingDims} frame(s) not yet viewed — width/height will be <code>null</code>. Open those frames first.
                  </div>
                )}
              </div>
            ) : (
              <div className="format-desc-box">
                <code>bbox_pixels</code> → <code>[x1, y1, x2, y2]</code> · <code>bbox_norm</code> → <code>[0–1]</code> relative to image size<br />
                Includes <code>merged_labels</code> array for detections with overlapping IoU matches.
                {missingDims > 0 && (
                  <div className="dim-warning">
                    ⚠ {missingDims} frame(s) not yet viewed — <code>bbox_norm</code> will be <code>null</code>.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={handleDownload} disabled={stats.anns === 0}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path d="M8 2v9M5 8l3 3 3-3M3 13h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            Download {format.toUpperCase()}
          </button>
        </div>
      </div>
    </div>
  )
}
