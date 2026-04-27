import { useState } from 'react'
import type { AnnotationBox } from '../types'
import { labelColor, hexAlpha } from '../utils/iouMerge'

interface Props {
  boxes: AnnotationBox[]
  selectedId: string | null
  onSelect: (id: string) => void
  onLabelChange: (id: string, label: string) => void
  onDelete: (id: string) => void
  onDeleteMergedLabel: (mergedDetectionId: string) => void
  onRestore: () => void
  uploadId: string | null
  onExport: () => void
}

interface EditState {
  id: string
  value: string
}

export function DetectionPanel({
  boxes, selectedId, onSelect, onLabelChange, onDelete, onDeleteMergedLabel, onRestore, uploadId, onExport,
}: Props) {
  const [editState, setEditState] = useState<EditState | null>(null)

  const visible = boxes.filter(b => !b.isDeleted)
  const deleted = boxes.filter(b => b.isDeleted)

  const commitEdit = () => {
    if (editState) {
      const trimmed = editState.value.trim()
      if (trimmed) onLabelChange(editState.id, trimmed)
      setEditState(null)
    }
  }

  return (
    <div className="det-panel">
      <div className="det-panel-header">
        <span className="det-panel-title">DETECTIONS</span>
        <div className="det-panel-actions">
          {deleted.length > 0 && (
            <button className="ghost-btn" onClick={onRestore} title="Restore all deleted">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path d="M2 8C2 4.686 4.686 2 8 2c2.01 0 3.8.938 4.97 2.4M14 8c0 3.314-2.686 6-6 6-2.01 0-3.8-.938-4.97-2.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                <path d="M12 2v3h-3M4 14v-3h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              Restore
            </button>
          )}
          {uploadId && (
            <button className="ghost-btn" onClick={onExport} title="Export JSON">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path d="M8 2v9M5 8l3 3 3-3M3 13h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="det-stats">
        <div className="det-stat">
          <span className="stat-num">{visible.length}</span>
          <span className="stat-label">visible</span>
        </div>
        <div className="det-stat">
          <span className="stat-num muted">{deleted.length}</span>
          <span className="stat-label">deleted</span>
        </div>
        <div className="det-stat">
          <span className="stat-num drawn">{visible.filter(b => b.isDrawn).length}</span>
          <span className="stat-label">drawn</span>
        </div>
      </div>

      <div className="det-list">
        {visible.length === 0 && (
          <div className="det-empty">No detections on this frame</div>
        )}

        {visible.map((box) => {
          const col = labelColor(box.label)
          const isSel = box.id === selectedId
          const isEditing = editState?.id === box.id

          return (
            <div
              key={box.id}
              className={`det-card${isSel ? ' selected' : ''}${box.isDrawn ? ' drawn' : ''}`}
              style={{ '--box-color': col } as React.CSSProperties}
              onClick={() => onSelect(box.id)}
            >
              {/* Color stripe */}
              <div className="det-stripe" style={{ background: col }} />

              <div className="det-body">
                {/* Top label row */}
                <div className="det-top-row">
                  {isEditing ? (
                    <input
                      className="label-input"
                      autoFocus
                      value={editState.value}
                      onChange={e => setEditState({ id: box.id, value: e.target.value })}
                      onBlur={commitEdit}
                      onKeyDown={e => {
                        if (e.key === 'Enter') commitEdit()
                        if (e.key === 'Escape') setEditState(null)
                      }}
                      onClick={e => e.stopPropagation()}
                    />
                  ) : (
                    <span
                      className="det-label top"
                      onDoubleClick={e => {
                        e.stopPropagation()
                        setEditState({ id: box.id, value: box.label })
                      }}
                    >
                      {box.label}
                    </span>
                  )}

                  {box.score != null && (
                    <span className="det-score">{Math.round(box.score * 100)}%</span>
                  )}

                  {box.isDrawn && <span className="drawn-badge">drawn</span>}
                </div>

                {/* Score bar */}
                {box.score != null && (
                  <div className="score-bar-track">
                    <div
                      className="score-bar-fill"
                      style={{ width: `${Math.round(box.score * 100)}%`, background: col }}
                    />
                  </div>
                )}

                {/* Merged sub-labels */}
                {box.mergedLabels.length > 1 && (
                  <div className="merged-labels">
                    {box.mergedLabels.slice(1).map((ml, idx) => (
                      <div key={ml.detectionId} className="merged-row">
                        <span className="merged-rank">#{idx + 2}</span>
                        <span className="merged-label">{ml.label}</span>
                        <span className="merged-score">{Math.round(ml.score * 100)}%</span>
                        <button
                          className="merged-del-btn"
                          title="Remove this label"
                          onClick={e => { e.stopPropagation(); onDeleteMergedLabel(ml.detectionId) }}
                        >
                          <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
                            <line x1="3" y1="3" x2="13" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                            <line x1="13" y1="3" x2="3" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Bbox coords */}
                <div className="det-bbox">
                  {box.bbox.map(v => Math.round(v)).join(', ')}
                </div>
              </div>

              {/* Actions */}
              <div className="det-actions">
                <button
                  className="det-action-btn edit"
                  title="Edit label (double-click)"
                  onClick={e => {
                    e.stopPropagation()
                    setEditState({ id: box.id, value: box.label })
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <path d="M11 2l3 3-8 8H3v-3l8-8z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
                  </svg>
                </button>
                <button
                  className="det-action-btn del"
                  title="Delete"
                  onClick={e => { e.stopPropagation(); onDelete(box.id) }}
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <line x1="3" y1="3" x2="13" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                    <line x1="13" y1="3" x2="3" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                  </svg>
                </button>
              </div>
            </div>
          )
        })}

        {/* Deleted section */}
        {deleted.length > 0 && (
          <div className="deleted-section">
            <div className="deleted-header">DELETED ({deleted.length})</div>
            {deleted.map(box => (
              <div key={box.id} className="det-card deleted">
                <div className="det-body">
                  <span className="det-label muted">{box.label}</span>
                </div>
                <button
                  className="det-action-btn restore"
                  onClick={() => onLabelChange(box.id, box.label)}
                  title="Undo delete"
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <path d="M4 8C4 5.79 5.79 4 8 4s4 1.79 4 4-1.79 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                    <path d="M4 4v3h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
