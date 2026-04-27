import type { Frame, AnnotationBox } from '../types'

interface Props {
  frames: Frame[]
  selectedId: string | null
  boxes: Record<string, AnnotationBox[]>
  exportSelectedIds: Set<string>
  onSelect: (id: string) => void
  onToggleExport: (id: string) => void
  onSelectAllExport: () => void
  onSelectNoneExport: () => void
}

export function FrameStrip({
  frames, selectedId, boxes, exportSelectedIds,
  onSelect, onToggleExport, onSelectAllExport, onSelectNoneExport,
}: Props) {
  if (!frames.length) {
    return (
      <div className="frame-strip empty">
        <span>No frames</span>
      </div>
    )
  }

  const allSelected = exportSelectedIds.size === frames.length
  const noneSelected = exportSelectedIds.size === 0

  return (
    <div className="frame-strip">
      <div className="strip-header">
        <span className="strip-label">FRAMES</span>
        <span className="strip-count">{frames.length}</span>
      </div>
      <div className="strip-list">
        {frames.map((f, i) => {
          const frameBoxes = boxes[f.id] ?? []
          const visible = frameBoxes.filter(b => !b.isDeleted)
          const hasEdits = frameBoxes.some(b => b.isDeleted || b.isDrawn)
          const isSel = f.id === selectedId
          const isExportChecked = exportSelectedIds.has(f.id)

          return (
            <div
              key={f.id}
              className={`strip-item${isSel ? ' selected' : ''}`}
              onClick={() => onSelect(f.id)}
            >
              <input
                type="checkbox"
                className="strip-export-check"
                checked={isExportChecked}
                onClick={e => e.stopPropagation()}
                onChange={() => onToggleExport(f.id)}
              />
              <div className="strip-thumb">
                <img
                  src={`/api/frames/${f.id}/image`}
                  alt={f.source_filename ?? `Frame ${i + 1}`}
                  loading="lazy"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = 'none'
                  }}
                />
                <div className="strip-index">{i + 1}</div>
                {hasEdits && <div className="strip-edit-dot" />}
              </div>
              <div className="strip-meta">
                <span className="strip-name">
                  {f.source_filename ? f.source_filename.split('/').pop() : `frame_${String(i).padStart(4, '0')}`}
                </span>
                <span className="strip-det-count">{visible.length} det</span>
              </div>
            </div>
          )
        })}
      </div>
      <div className="strip-export-footer">
        <span className="strip-export-count">{exportSelectedIds.size}/{frames.length} for export</span>
        <div className="strip-export-btns">
          <button className="strip-export-mini" onClick={onSelectAllExport} disabled={allSelected}>All</button>
          <button className="strip-export-mini" onClick={onSelectNoneExport} disabled={noneSelected}>None</button>
        </div>
      </div>
    </div>
  )
}
