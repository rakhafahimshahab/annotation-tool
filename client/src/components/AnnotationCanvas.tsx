import { useEffect, useRef, useState, useCallback } from 'react'
import type { AnnotationBox, Frame } from '../types'
import { labelColor, hexAlpha } from '../utils/iouMerge'

const HANDLE = 7
const HANDLE_HIT = 12

type Corner = 'tl' | 'tr' | 'bl' | 'br'

interface Transform {
  scale: number
  ox: number
  oy: number
}

interface Props {
  frame: Frame | null
  boxes: AnnotationBox[]
  selectedId: string | null
  mode: 'select' | 'draw'
  newLabel: string
  onSelect: (id: string | null) => void
  onBoxCreate: (bbox: [number, number, number, number], label: string) => void
  onBoxUpdate: (id: string, bbox: [number, number, number, number]) => void
  onBoxUpdateCommit: (id: string, bbox: [number, number, number, number]) => void
  onBoxDelete: (id: string) => void
  onModeChange: (m: 'select' | 'draw') => void
  onImageLoad?: (frameId: string, w: number, h: number) => void
}

export function AnnotationCanvas({
  frame, boxes, selectedId, mode, newLabel,
  onSelect, onBoxCreate, onBoxUpdate, onBoxUpdateCommit, onBoxDelete, onModeChange, onImageLoad,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null)
  const [tf, setTf] = useState<Transform>({ scale: 1, ox: 0, oy: 0 })
  const tfRef = useRef(tf)
  tfRef.current = tf
  const fitTfRef = useRef<Transform>({ scale: 1, ox: 0, oy: 0 })

  const [hideDetections, setHideDetections] = useState(false)
  const [zoomLevel, setZoomLevel] = useState(1) // multiplier on top of fit

  const [drawStart, setDrawStart] = useState<{ ix: number; iy: number } | null>(null)
  const [drawCur, setDrawCur] = useState<{ ix: number; iy: number } | null>(null)
  const [drag, setDrag] = useState<{ id: string; sx: number; sy: number; ob: number[] } | null>(null)
  const [resize, setResize] = useState<{ id: string; corner: Corner; sx: number; sy: number; ob: number[] } | null>(null)
  const [hovId, setHovId] = useState<string | null>(null)

  // Pan state — tracks canvas-px origin so we don't need imgSize
  const panRef = useRef<{ startCx: number; startCy: number; startOx: number; startOy: number } | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  // Load image
  useEffect(() => {
    imgRef.current = null
    setImgSize(null)
    setHideDetections(false)
    setZoomLevel(1)
    if (!frame) return
    const img = new Image()
    img.onload = () => {
      imgRef.current = img
      setImgSize({ w: img.naturalWidth, h: img.naturalHeight })
      if (frame) onImageLoad?.(frame.id, img.naturalWidth, img.naturalHeight)
    }
    img.onerror = () => { imgRef.current = null; setImgSize(null) }
    img.src = `/api/frames/${frame.id}/image`
  }, [frame?.id])

  // Fit to container
  const recalcTransform = useCallback(() => {
    const c = canvasRef.current
    const cont = containerRef.current
    if (!c || !cont || !imgSize) return
    const cw = cont.clientWidth
    const ch = cont.clientHeight
    c.width = cw
    c.height = ch
    const scale = Math.min(cw / imgSize.w, ch / imgSize.h)
    const ox = (cw - imgSize.w * scale) / 2
    const oy = (ch - imgSize.h * scale) / 2
    fitTfRef.current = { scale, ox, oy }
    setZoomLevel(z => {
      const newScale = scale * z
      const cx = cw / 2
      const cy = ch / 2
      const newOx = cx - (cx - ox) * z
      const newOy = cy - (cy - oy) * z
      setTf({ scale: newScale, ox: newOx, oy: newOy })
      return z
    })
  }, [imgSize])

  useEffect(() => {
    recalcTransform()
    const obs = new ResizeObserver(recalcTransform)
    if (containerRef.current) obs.observe(containerRef.current)
    return () => obs.disconnect()
  }, [recalcTransform])

  // Apply zoom level centered on the canvas center, relative to current pan position
  const applyZoom = useCallback((newZ: number) => {
    const fit = fitTfRef.current
    const c = canvasRef.current
    if (!c) return
    const cx = c.width / 2
    const cy = c.height / 2
    const cur = tfRef.current
    const newScale = fit.scale * newZ
    const ratio = newScale / cur.scale
    setTf({ scale: newScale, ox: cx - (cx - cur.ox) * ratio, oy: cy - (cy - cur.oy) * ratio })
    setZoomLevel(newZ)
  }, [])

  const zoomIn  = () => applyZoom(Math.min(zoomLevel * 1.4, 20))
  const zoomOut = () => applyZoom(Math.max(zoomLevel / 1.4, 0.1))
  const zoomReset = () => applyZoom(1)

  // Render
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.fillStyle = '#0a0c10'
    ctx.fillRect(0, 0, c.width, c.height)

    if (imgRef.current && imgSize) {
      ctx.drawImage(imgRef.current, tf.ox, tf.oy, imgSize.w * tf.scale, imgSize.h * tf.scale)
    } else {
      ctx.fillStyle = '#10141c'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#475569'
      ctx.font = '14px "Sora", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(frame ? 'Loading image…' : 'Select a frame', c.width / 2, c.height / 2)
      ctx.textAlign = 'left'
    }

    if (hideDetections) return
    for (const box of boxes) {
      if (box.isDeleted) continue
      const [x1, y1, x2, y2] = box.bbox
      const cx1 = x1 * tf.scale + tf.ox
      const cy1 = y1 * tf.scale + tf.oy
      const cx2 = x2 * tf.scale + tf.ox
      const cy2 = y2 * tf.scale + tf.oy
      const bw = cx2 - cx1
      const bh = cy2 - cy1
      const col = labelColor(box.label)
      const isSel = box.id === selectedId
      const isHov = box.id === hovId

      ctx.fillStyle = hexAlpha(col, isSel ? 0.18 : isHov ? 0.10 : 0.04)
      ctx.fillRect(cx1, cy1, bw, bh)

      ctx.strokeStyle = col
      ctx.lineWidth = isSel ? 2.5 : isHov ? 1.8 : 1.4
      if (box.isDrawn) ctx.setLineDash([6, 3])
      ctx.strokeRect(cx1, cy1, bw, bh)
      ctx.setLineDash([])

      const mergeCount = box.mergedLabels.length
      const text = mergeCount > 1 ? `${box.label}  +${mergeCount - 1}` : box.label
      const scoreStr = box.score != null ? `  ${Math.round(box.score * 100)}%` : ''
      const badge = text + scoreStr
      ctx.font = '500 11px "JetBrains Mono", monospace'
      const tw = ctx.measureText(badge).width
      const bpx = cx1
      const bpy = cy1 > 20 ? cy1 - 1 : cy1 + 18
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.roundRect(bpx, bpy - 17, tw + 10, 18, 3)
      ctx.fill()
      ctx.fillStyle = '#000000dd'
      ctx.fillText(badge, bpx + 5, bpy - 4)

      if (isSel) {
        const corners: [number, number][] = [[cx1, cy1], [cx2, cy1], [cx1, cy2], [cx2, cy2]]
        for (const [hx, hy] of corners) {
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = col
          ctx.lineWidth = 1.5
          ctx.fillRect(hx - HANDLE / 2, hy - HANDLE / 2, HANDLE, HANDLE)
          ctx.strokeRect(hx - HANDLE / 2, hy - HANDLE / 2, HANDLE, HANDLE)
        }
      }
    }

    if (drawStart && drawCur) {
      const ix1 = Math.min(drawStart.ix, drawCur.ix)
      const iy1 = Math.min(drawStart.iy, drawCur.iy)
      const ix2 = Math.max(drawStart.ix, drawCur.ix)
      const iy2 = Math.max(drawStart.iy, drawCur.iy)
      const dx = ix1 * tf.scale + tf.ox
      const dy = iy1 * tf.scale + tf.oy
      const dw = (ix2 - ix1) * tf.scale
      const dh = (iy2 - iy1) * tf.scale
      ctx.strokeStyle = '#f59e0b'
      ctx.lineWidth = 2
      ctx.setLineDash([6, 3])
      ctx.strokeRect(dx, dy, dw, dh)
      ctx.fillStyle = 'rgba(245,158,11,0.08)'
      ctx.fillRect(dx, dy, dw, dh)
      ctx.setLineDash([])
    }
  }, [boxes, selectedId, hovId, tf, drawStart, drawCur, frame, imgSize, hideDetections])

  const toImg = useCallback((cx: number, cy: number): [number, number] => {
    const t = tfRef.current
    return [(cx - t.ox) / t.scale, (cy - t.oy) / t.scale]
  }, [])

  const clampImg = useCallback((ix: number, iy: number): [number, number] => {
    const s = imgSize
    if (!s) return [ix, iy]
    return [Math.max(0, Math.min(s.w, ix)), Math.max(0, Math.min(s.h, iy))]
  }, [imgSize])

  const hitBox = useCallback((ix: number, iy: number): string | null => {
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i]
      if (b.isDeleted) continue
      const [x1, y1, x2, y2] = b.bbox
      if (ix >= x1 && ix <= x2 && iy >= y1 && iy <= y2) return b.id
    }
    return null
  }, [boxes])

  const hitCorner = useCallback((cx: number, cy: number, boxId: string): Corner | null => {
    const b = boxes.find(x => x.id === boxId)
    if (!b) return null
    const t = tfRef.current
    const [x1, y1, x2, y2] = b.bbox
    const pts: [Corner, number, number][] = [
      ['tl', x1, y1], ['tr', x2, y1], ['bl', x1, y2], ['br', x2, y2],
    ]
    for (const [c, ix, iy] of pts) {
      const px = ix * t.scale + t.ox
      const py = iy * t.scale + t.oy
      if (Math.abs(cx - px) <= HANDLE_HIT && Math.abs(cy - py) <= HANDLE_HIT) return c
    }
    return null
  }, [boxes])

  const getPos = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { cx: e.clientX - r.left, cy: e.clientY - r.top }
  }

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    const { cx, cy } = getPos(e)
    const [ix, iy] = clampImg(...toImg(cx, cy))

    if (mode === 'draw') {
      setDrawStart({ ix, iy })
      setDrawCur({ ix, iy })
      return
    }

    if (selectedId) {
      const corner = hitCorner(cx, cy, selectedId)
      if (corner) {
        const b = boxes.find(x => x.id === selectedId)!
        setResize({ id: selectedId, corner, sx: ix, sy: iy, ob: [...b.bbox] })
        return
      }
    }

    const hit = hitBox(ix, iy)
    if (hit) {
      onSelect(hit)
      const b = boxes.find(x => x.id === hit)!
      setDrag({ id: hit, sx: ix, sy: iy, ob: [...b.bbox] })
    } else {
      // Start potential pan — confirmed in onMouseMove if cursor moves enough
      panRef.current = { startCx: cx, startCy: cy, startOx: tfRef.current.ox, startOy: tfRef.current.oy }
    }
  }

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { cx, cy } = getPos(e)

    // Pan: committed once cursor moves >4px from mousedown on empty space
    if (panRef.current) {
      const dx = cx - panRef.current.startCx
      const dy = cy - panRef.current.startCy
      if (!isPanning && Math.abs(dx) + Math.abs(dy) > 4) setIsPanning(true)
      if (isPanning || Math.abs(dx) + Math.abs(dy) > 4) {
        setTf(prev => ({ ...prev, ox: panRef.current!.startOx + dx, oy: panRef.current!.startOy + dy }))
        return
      }
    }

    const [ix, iy] = clampImg(...toImg(cx, cy))

    if (drawStart) { setDrawCur({ ix, iy }); return }

    if (drag) {
      const dx = ix - drag.sx
      const dy = iy - drag.sy
      const [ox1, oy1, ox2, oy2] = drag.ob
      const w = ox2 - ox1, h = oy2 - oy1
      const sz = imgSize
      const nx1 = Math.max(0, Math.min((sz?.w ?? 9999) - w, ox1 + dx))
      const ny1 = Math.max(0, Math.min((sz?.h ?? 9999) - h, oy1 + dy))
      onBoxUpdate(drag.id, [nx1, ny1, nx1 + w, ny1 + h])
      return
    }

    if (resize) {
      const { corner, sx, sy, ob: [ox1, oy1, ox2, oy2] } = resize
      const dx = ix - sx, dy = iy - sy
      let nx1 = ox1, ny1 = oy1, nx2 = ox2, ny2 = oy2
      if (corner === 'tl') { nx1 += dx; ny1 += dy }
      if (corner === 'tr') { nx2 += dx; ny1 += dy }
      if (corner === 'bl') { nx1 += dx; ny2 += dy }
      if (corner === 'br') { nx2 += dx; ny2 += dy }
      const sz = imgSize
      onBoxUpdate(resize.id, [
        Math.max(0, Math.min(nx1, nx2)),
        Math.max(0, Math.min(ny1, ny2)),
        Math.min(sz?.w ?? 9999, Math.max(nx1, nx2)),
        Math.min(sz?.h ?? 9999, Math.max(ny1, ny2)),
      ])
      return
    }

    setHovId(hitBox(ix, iy))
  }

  const onMouseUp = () => {
    if (panRef.current) {
      // If we barely moved, treat as a click → deselect
      if (!isPanning) onSelect(null)
      panRef.current = null
      setIsPanning(false)
      return
    }

    if (drawStart && drawCur) {
      const ix1 = Math.min(drawStart.ix, drawCur.ix)
      const iy1 = Math.min(drawStart.iy, drawCur.iy)
      const ix2 = Math.max(drawStart.ix, drawCur.ix)
      const iy2 = Math.max(drawStart.iy, drawCur.iy)
      if (Math.abs(ix2 - ix1) > 5 && Math.abs(iy2 - iy1) > 5) {
        onBoxCreate([ix1, iy1, ix2, iy2], newLabel)
      }
      setDrawStart(null)
      setDrawCur(null)
      onModeChange('select')
    }
    if (drag) {
      const box = boxes.find(b => b.id === drag.id)
      if (box) onBoxUpdateCommit(drag.id, box.bbox)
      setDrag(null)
    }
    if (resize) {
      const box = boxes.find(b => b.id === resize.id)
      if (box) onBoxUpdateCommit(resize.id, box.bbox)
      setResize(null)
    }
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) onBoxDelete(selectedId)
      if (e.key === 'Escape') onSelect(null)
      if (e.key === 'h' || e.key === 'H') setHideDetections(h => !h)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [selectedId, onBoxDelete, onSelect])

  const zoomPct = Math.round(zoomLevel * 100)

  const cursor = isPanning ? 'grabbing'
    : mode === 'draw' ? 'crosshair'
    : hovId ? 'pointer'
    : zoomLevel > 1 ? 'grab'
    : 'default'

  return (
    <div ref={containerRef} className="canvas-container">
      <canvas
        ref={canvasRef}
        className="annotation-canvas"
        style={{ cursor }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={() => { setHovId(null); if (!drag && !resize) onMouseUp() }}
      />

      <div className="canvas-toolbar">
        <button
          className={`tool-btn${mode === 'select' ? ' active' : ''}`}
          onClick={() => onModeChange('select')}
          title="Select / Move (S)"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M3 2L3 12L6.5 9L9 14L10.5 13.5L8 8.5L12 8L3 2Z" fill="currentColor"/>
          </svg>
        </button>
        <button
          className={`tool-btn${mode === 'draw' ? ' active' : ''}`}
          onClick={() => onModeChange('draw')}
          title="Draw box (D)"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <rect x="2" y="2" width="12" height="12" rx="1" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 2" fill="none"/>
            <line x1="8" y1="5" x2="8" y2="11" stroke="currentColor" strokeWidth="1.5"/>
            <line x1="5" y1="8" x2="11" y2="8" stroke="currentColor" strokeWidth="1.5"/>
          </svg>
        </button>
        <button
          className={`tool-btn${hideDetections ? ' active' : ''}`}
          onClick={() => setHideDetections(h => !h)}
          title={hideDetections ? 'Show detections (H)' : 'Hide detections (H)'}
        >
          {hideDetections ? (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2 2l12 12M6.5 6.6A2 2 0 0 0 9.4 9.5M4.2 4.3C2.9 5.2 2 6.5 2 8c0 0 2 4 6 4a6 6 0 0 0 3.8-1.4M6 3.1A6.7 6.7 0 0 1 8 3c4 0 6 4 6 4a9 9 0 0 1-1.5 2.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2 8s2-4 6-4 6 4 6 4-2 4-6 4-6-4-6-4z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
              <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.4"/>
            </svg>
          )}
        </button>

        <div className="toolbar-sep" />

        <button className="tool-btn" onClick={zoomOut} title="Zoom out" disabled={zoomLevel <= 0.11}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4"/>
            <line x1="5" y1="7" x2="9" y2="7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
            <line x1="10.5" y1="10.5" x2="13.5" y2="13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
        </button>
        <button className="tool-btn zoom-pct" onClick={zoomReset} title="Reset zoom">
          {zoomPct}%
        </button>
        <button className="tool-btn" onClick={zoomIn} title="Zoom in" disabled={zoomLevel >= 19.9}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4"/>
            <line x1="5" y1="7" x2="9" y2="7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
            <line x1="7" y1="5" x2="7" y2="9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
            <line x1="10.5" y1="10.5" x2="13.5" y2="13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
        </button>

        {selectedId && (
          <button
            className="tool-btn danger"
            onClick={() => onBoxDelete(selectedId)}
            title="Delete selected (Del)"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M6 2h4M2 4h12M5 4l.5 9h5L11 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}
