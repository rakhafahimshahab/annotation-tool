import { useState, useEffect, useCallback } from 'react'
import type { Upload, Frame, AnnotationBox, AnnotationEditRecord } from './types'
import { mergeDetections } from './utils/iouMerge'
import { api } from './api'
import { AnnotationCanvas } from './components/AnnotationCanvas'
import { FrameStrip } from './components/FrameStrip'
import { DetectionPanel } from './components/DetectionPanel'
import { ExportModal } from './components/ExportModal'

function buildBoxes(
  frame: Frame,
  overrides: AnnotationEditRecord[],
): AnnotationBox[] {
  const groups = mergeDetections(frame.detections)

  const deletedIds = new Set<string>()
  const editMap = new Map<string, AnnotationEditRecord>()
  const drawnBoxes: AnnotationBox[] = []

  for (const ov of overrides) {
    if (ov.action === 'delete' && ov.detection_id) deletedIds.add(ov.detection_id)
    if (ov.action === 'edit' && ov.detection_id) editMap.set(ov.detection_id, ov)
    if (ov.action === 'draw') {
      drawnBoxes.push({
        id: ov.id,
        detectionId: null,
        bbox: (ov.bbox ?? [0, 0, 10, 10]) as [number, number, number, number],
        label: ov.label ?? 'unknown',
        score: ov.score,
        isDeleted: false,
        isDrawn: true,
        mergedLabels: [],
        annotationId: ov.id,
      })
    }
  }

  const result: AnnotationBox[] = groups.map(g => {
    const filteredLabels = g.labels.filter(l => !deletedIds.has(l.detectionId))
    // Deleting the group representative (g.id) hides the whole box;
    // individual sub-label deletions only remove that label from the card.
    const allDeleted = deletedIds.has(g.id)
    const edit = editMap.get(g.id)
    const topLabel = filteredLabels[0]?.label ?? g.label
    const topScore = filteredLabels[0]?.score ?? g.score
    return {
      id: g.id,
      detectionId: g.id,
      bbox: (edit?.bbox ?? g.bbox) as [number, number, number, number],
      label: edit?.label ?? topLabel,
      score: topScore,
      isDeleted: allDeleted,
      isDrawn: false,
      mergedLabels: filteredLabels,
      annotationId: edit?.id,
    }
  })

  return [...result, ...drawnBoxes]
}

export default function App() {
  const [uploads, setUploads] = useState<Upload[]>([])
  const [selectedUploadId, setSelectedUploadId] = useState<string | null>(null)
  const [frames, setFrames] = useState<Frame[]>([])
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null)
  const [overrides, setOverrides] = useState<Record<string, AnnotationEditRecord[]>>({})
  const [boxCache, setBoxCache] = useState<Record<string, AnnotationBox[]>>({})
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null)
  const [mode, setMode] = useState<'select' | 'draw'>('select')
  const [newLabel, setNewLabel] = useState('animal')
  const [loadingFrames, setLoadingFrames] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [showExport, setShowExport] = useState(false)
  const [imgDims, setImgDims] = useState<Record<string, { w: number; h: number }>>({})
  const [exportSelectedIds, setExportSelectedIds] = useState<Set<string>>(new Set())

  type Snapshot = { overrides: AnnotationEditRecord[]; boxes: AnnotationBox[] }
  const [undoStack, setUndoStack] = useState<Record<string, Snapshot[]>>({})
  const [redoStack, setRedoStack] = useState<Record<string, Snapshot[]>>({})

  const selectedFrame = frames.find(f => f.id === selectedFrameId) ?? null
  const currentBoxes = selectedFrameId ? (boxCache[selectedFrameId] ?? []) : []

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2500)
  }

  // Load uploads on mount
  useEffect(() => {
    api.listUploads().then(setUploads).catch(console.error)
  }, [])

  // Load frames when upload changes
  useEffect(() => {
    if (!selectedUploadId) { setFrames([]); return }
    setLoadingFrames(true)
    api.getUploadFrames(selectedUploadId)
      .then(data => {
        setFrames(data)
        if (data.length) setSelectedFrameId(data[0].id)
        setBoxCache({})
        setOverrides({})
        setExportSelectedIds(new Set())
      })
      .catch(console.error)
      .finally(() => setLoadingFrames(false))
  }, [selectedUploadId])

  // Load overrides when frame changes, build box cache
  const loadFrame = useCallback(async (frameId: string, frame: Frame) => {
    let frameOverrides = overrides[frameId]
    if (!frameOverrides) {
      try {
        frameOverrides = await api.getFrameAnnotations(frameId)
        setOverrides(prev => ({ ...prev, [frameId]: frameOverrides }))
      } catch {
        frameOverrides = []
      }
    }
    const boxes = buildBoxes(frame, frameOverrides)
    setBoxCache(prev => ({ ...prev, [frameId]: boxes }))
    setSelectedBoxId(null)
  }, [overrides])

  useEffect(() => {
    if (!selectedFrameId) return
    const frame = frames.find(f => f.id === selectedFrameId)
    if (!frame) return
    loadFrame(selectedFrameId, frame)
  }, [selectedFrameId, frames])

  const rebuildFrame = (frameId: string, newOverrides: AnnotationEditRecord[], skipHistory = false) => {
    const frame = frames.find(f => f.id === frameId)
    if (!frame) return
    if (!skipHistory) {
      setUndoStack(prev => ({
        ...prev,
        [frameId]: [...(prev[frameId] ?? []).slice(-29), {
          overrides: overrides[frameId] ?? [],
          boxes: boxCache[frameId] ?? [],
        }],
      }))
      setRedoStack(prev => ({ ...prev, [frameId]: [] }))
    }
    setOverrides(prev => ({ ...prev, [frameId]: newOverrides }))
    setBoxCache(prev => ({ ...prev, [frameId]: buildBoxes(frame, newOverrides) }))
  }

  const handleUndo = useCallback(() => {
    if (!selectedFrameId) return
    const stack = undoStack[selectedFrameId] ?? []
    if (!stack.length) return
    const snapshot = stack[stack.length - 1]
    setRedoStack(prev => ({
      ...prev,
      [selectedFrameId]: [...(prev[selectedFrameId] ?? []), {
        overrides: overrides[selectedFrameId] ?? [],
        boxes: boxCache[selectedFrameId] ?? [],
      }],
    }))
    setUndoStack(prev => ({ ...prev, [selectedFrameId]: stack.slice(0, -1) }))
    setOverrides(prev => ({ ...prev, [selectedFrameId]: snapshot.overrides }))
    setBoxCache(prev => ({ ...prev, [selectedFrameId]: snapshot.boxes }))
    setSelectedBoxId(null)
  }, [selectedFrameId, undoStack, redoStack, overrides, boxCache])

  const handleRedo = useCallback(() => {
    if (!selectedFrameId) return
    const stack = redoStack[selectedFrameId] ?? []
    if (!stack.length) return
    const snapshot = stack[stack.length - 1]
    setUndoStack(prev => ({
      ...prev,
      [selectedFrameId]: [...(prev[selectedFrameId] ?? []), {
        overrides: overrides[selectedFrameId] ?? [],
        boxes: boxCache[selectedFrameId] ?? [],
      }],
    }))
    setRedoStack(prev => ({ ...prev, [selectedFrameId]: stack.slice(0, -1) }))
    setOverrides(prev => ({ ...prev, [selectedFrameId]: snapshot.overrides }))
    setBoxCache(prev => ({ ...prev, [selectedFrameId]: snapshot.boxes }))
    setSelectedBoxId(null)
  }, [selectedFrameId, undoStack, redoStack, overrides, boxCache])

  const handleBoxDelete = async (boxId: string) => {
    if (!selectedFrameId || !selectedUploadId) return
    const box = currentBoxes.find(b => b.id === boxId)
    if (!box) return

    try {
      if (box.isDrawn && box.annotationId) {
        // Delete the drawn annotation record entirely
        await api.deleteAnnotation(box.annotationId)
        const next = (overrides[selectedFrameId] ?? []).filter(o => o.id !== box.annotationId)
        rebuildFrame(selectedFrameId, next)
      } else if (box.detectionId) {
        // Mark original detection as deleted
        const res = await api.saveAnnotation({
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: box.detectionId,
          action: 'delete',
        })
        const existing = (overrides[selectedFrameId] ?? []).filter(
          o => !(o.detection_id === box.detectionId && o.action === 'delete')
        )
        const newRec: AnnotationEditRecord = {
          id: res.id,
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: box.detectionId,
          action: 'delete',
          label: null,
          score: null,
          bbox: null,
        }
        rebuildFrame(selectedFrameId, [...existing, newRec])
      }
      setSelectedBoxId(null)
    } catch (e) {
      console.error(e)
    }
  }

  const handleBoxUpdate = (boxId: string, bbox: [number, number, number, number]) => {
    if (!selectedFrameId) return
    setBoxCache(prev => ({
      ...prev,
      [selectedFrameId]: (prev[selectedFrameId] ?? []).map(b =>
        b.id === boxId ? { ...b, bbox } : b
      ),
    }))
  }

  const handleBoxUpdateCommit = async (boxId: string, bbox: [number, number, number, number]) => {
    if (!selectedFrameId || !selectedUploadId) return
    const box = currentBoxes.find(b => b.id === boxId)
    if (!box) return

    try {
      if (box.isDrawn && box.annotationId) {
        await api.updateAnnotation(box.annotationId, {
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: null,
          action: 'draw',
          label: box.label,
          bbox: [...bbox],
        })
        const next = (overrides[selectedFrameId] ?? []).map(o =>
          o.id === box.annotationId ? { ...o, bbox } : o
        )
        setOverrides(prev => ({ ...prev, [selectedFrameId]: next }))
      } else if (box.detectionId) {
        const res = await api.saveAnnotation({
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: box.detectionId,
          action: 'edit',
          label: box.label,
          bbox: [...bbox],
        })
        const existing = (overrides[selectedFrameId] ?? []).filter(
          o => !(o.detection_id === box.detectionId && o.action === 'edit')
        )
        const newRec: AnnotationEditRecord = {
          id: res.id,
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: box.detectionId,
          action: 'edit',
          label: box.label,
          score: box.score,
          bbox,
        }
        rebuildFrame(selectedFrameId, [...existing, newRec])
      }
    } catch (e) {
      console.error(e)
    }
  }

  const handleBoxCreate = async (bbox: [number, number, number, number], label: string) => {
    if (!selectedFrameId || !selectedUploadId) return
    try {
      const res = await api.saveAnnotation({
        frame_id: selectedFrameId,
        upload_id: selectedUploadId,
        detection_id: null,
        action: 'draw',
        label,
        bbox: [...bbox],
      })
      const newRec: AnnotationEditRecord = {
        id: res.id,
        frame_id: selectedFrameId,
        upload_id: selectedUploadId,
        detection_id: null,
        action: 'draw',
        label,
        score: null,
        bbox,
      }
      rebuildFrame(selectedFrameId, [...(overrides[selectedFrameId] ?? []), newRec])
      setSelectedBoxId(res.id)
    } catch (e) {
      console.error(e)
    }
  }

  const handleLabelChange = async (boxId: string, label: string) => {
    if (!selectedFrameId || !selectedUploadId) return
    const box = currentBoxes.find(b => b.id === boxId)
    if (!box) return

    // If it was deleted, undo the deletion
    if (box.isDeleted && box.detectionId) {
      const next = (overrides[selectedFrameId] ?? []).filter(
        o => !(o.detection_id === box.detectionId && o.action === 'delete')
      )
      rebuildFrame(selectedFrameId, next)
      return
    }

    try {
      if (box.isDrawn && box.annotationId) {
        await api.updateAnnotation(box.annotationId, {
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: null,
          action: 'draw',
          label,
          bbox: [...box.bbox],
        })
        const next = (overrides[selectedFrameId] ?? []).map(o =>
          o.id === box.annotationId ? { ...o, label } : o
        )
        rebuildFrame(selectedFrameId, next)
      } else if (box.detectionId) {
        const res = await api.saveAnnotation({
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: box.detectionId,
          action: 'edit',
          label,
          bbox: [...box.bbox],
        })
        const existing = (overrides[selectedFrameId] ?? []).filter(
          o => !(o.detection_id === box.detectionId && o.action === 'edit')
        )
        const newRec: AnnotationEditRecord = {
          id: res.id,
          frame_id: selectedFrameId,
          upload_id: selectedUploadId,
          detection_id: box.detectionId,
          action: 'edit',
          label,
          score: box.score,
          bbox: box.bbox,
        }
        rebuildFrame(selectedFrameId, [...existing, newRec])
      }
    } catch (e) {
      console.error(e)
    }
  }

  const handleMergedLabelDelete = async (mergedDetectionId: string) => {
    if (!selectedFrameId || !selectedUploadId) return
    try {
      const res = await api.saveAnnotation({
        frame_id: selectedFrameId,
        upload_id: selectedUploadId,
        detection_id: mergedDetectionId,
        action: 'delete',
      })
      const existing = (overrides[selectedFrameId] ?? []).filter(
        o => !(o.detection_id === mergedDetectionId && o.action === 'delete')
      )
      const newRec: AnnotationEditRecord = {
        id: res.id,
        frame_id: selectedFrameId,
        upload_id: selectedUploadId,
        detection_id: mergedDetectionId,
        action: 'delete',
        label: null,
        score: null,
        bbox: null,
      }
      rebuildFrame(selectedFrameId, [...existing, newRec])
    } catch (e) {
      console.error(e)
    }
  }

  const handleRestore = async () => {
    if (!selectedFrameId) return
    try {
      await api.restoreFrame(selectedFrameId)
      rebuildFrame(selectedFrameId, [])
      showToast('Frame restored to original detections')
    } catch (e) {
      console.error(e)
    }
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        e.preventDefault()
        handleUndo()
      }
      if (e.key === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
        e.preventDefault()
        handleRedo()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [handleUndo, handleRedo])

  const handleImageLoad = useCallback((frameId: string, w: number, h: number) => {
    setImgDims(prev => prev[frameId]?.w === w ? prev : { ...prev, [frameId]: { w, h } })
  }, [])

  const handleExport = () => {
    if (selectedUploadId) setShowExport(true)
  }

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const imageFiles = Array.from(files).filter(f => f.type.startsWith('image/'))
    if (!imageFiles.length) { showToast('No image files selected'); return }
    setUploading(true)
    try {
      const result = await api.uploadLocalImages(imageFiles)
      const freshUploads = await api.listUploads()
      setUploads(freshUploads)
      setSelectedUploadId(result.upload_id)
      showToast(`Uploaded ${result.frame_count} image${result.frame_count !== 1 ? 's' : ''}`)
    } catch (e) {
      console.error(e)
      showToast('Upload failed')
    } finally {
      setUploading(false)
    }
  }

  const selectedUpload = uploads.find(u => u.id === selectedUploadId)

  return (
    <div className="app">
      {/* Header */}
      <header className="app-header">
        <div className="header-brand">
          <span className="brand-mark">◈</span>
          <span className="brand-name">Annotate</span>
        </div>

        <div className="header-center">
          <select
            className="upload-select"
            value={selectedUploadId ?? ''}
            onChange={e => setSelectedUploadId(e.target.value || null)}
          >
            <option value="">— select upload —</option>
            {uploads.map(u => (
              <option key={u.id} value={u.id}>
                {u.projects?.name ?? 'Unknown project'} · {u.upload_type} · {u.frame_count}f · {u.id.slice(0, 8)}
              </option>
            ))}
          </select>

          <label className={`upload-img-btn${uploading ? ' uploading' : ''}`} title="Upload images from disk">
            <input
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              disabled={uploading}
              onChange={e => handleUploadFiles(e.target.files)}
              onClick={e => { (e.target as HTMLInputElement).value = '' }}
            />
            {uploading ? (
              <span className="spinner" style={{ width: 13, height: 13, borderWidth: 1.5 }} />
            ) : (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path d="M8 11V3M5 6l3-3 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M3 13h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
            )}
            {uploading ? 'Uploading…' : 'Upload'}
          </label>
        </div>

        <div className="header-right">
          {selectedFrameId && (
            <div className="label-row">
              <span className="label-hint">New box label:</span>
              <input
                className="new-label-input"
                value={newLabel}
                onChange={e => setNewLabel(e.target.value)}
                placeholder="label"
              />
            </div>
          )}
          {selectedUploadId && frames.length > 0 && (
            <button className="export-training-btn" onClick={() => setShowExport(true)}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path d="M8 2v9M5 8l3 3 3-3M3 13h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              Export Training
            </button>
          )}
          {selectedUpload && (
            <span className="upload-status" data-status={selectedUpload.status}>
              {selectedUpload.status}
            </span>
          )}
        </div>
      </header>

      {/* Body */}
      <div className="app-body">
        {/* Left: frame strip */}
        {loadingFrames ? (
          <div className="frame-strip loading"><span className="spinner" /></div>
        ) : (
          <FrameStrip
            frames={frames}
            selectedId={selectedFrameId}
            boxes={boxCache}
            exportSelectedIds={exportSelectedIds}
            onSelect={id => { setSelectedFrameId(id); setSelectedBoxId(null); setBoxCache(prev => ({ ...prev, [id]: prev[id] ?? [] })) }}
            onToggleExport={id => setExportSelectedIds(prev => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id); else next.add(id)
              return next
            })}
            onSelectAllExport={() => setExportSelectedIds(new Set(frames.map(f => f.id)))}
            onSelectNoneExport={() => setExportSelectedIds(new Set())}
          />
        )}

        {/* Center: canvas */}
        <main className="canvas-area">
          <AnnotationCanvas
            frame={selectedFrame}
            boxes={currentBoxes}
            selectedId={selectedBoxId}
            mode={mode}
            newLabel={newLabel}
            onSelect={setSelectedBoxId}
            onBoxCreate={handleBoxCreate}
            onBoxUpdate={handleBoxUpdate}
            onBoxUpdateCommit={handleBoxUpdateCommit}
            onBoxDelete={handleBoxDelete}
            onModeChange={setMode}
            onImageLoad={handleImageLoad}
          />

          {/* Bottom info bar */}
          {selectedFrame && (
            <div className="frame-infobar">
              <span className="infobar-filename">{selectedFrame.source_filename ?? selectedFrame.id}</span>
              <span className="infobar-id">{selectedFrame.id}</span>
              <span className="infobar-dets">{currentBoxes.filter(b => !b.isDeleted).length} visible</span>
              {selectedBoxId && (
                <span className="infobar-selected">
                  Selected: {currentBoxes.find(b => b.id === selectedBoxId)?.label}
                </span>
              )}
              <span className="infobar-hint">
                {mode === 'draw' ? 'Drag to draw · release to place' : 'Click to select · Del to delete · D to draw · H to hide'}
              </span>
            </div>
          )}
        </main>

        {/* Right: detection panel */}
        <DetectionPanel
          boxes={currentBoxes}
          selectedId={selectedBoxId}
          onSelect={setSelectedBoxId}
          onLabelChange={handleLabelChange}
          onDelete={handleBoxDelete}
          onDeleteMergedLabel={handleMergedLabelDelete}
          onRestore={handleRestore}
          uploadId={selectedUploadId}
          onExport={handleExport}
        />
      </div>

      {/* Toast */}
      {toast && <div className="toast">{toast}</div>}

      {/* Export modal */}
      {showExport && selectedUploadId && (
        <ExportModal
          frames={frames}
          boxCache={boxCache}
          imgDims={imgDims}
          uploadId={selectedUploadId}
          exportSelectedIds={exportSelectedIds}
          onClose={() => setShowExport(false)}
        />
      )}
    </div>
  )
}
