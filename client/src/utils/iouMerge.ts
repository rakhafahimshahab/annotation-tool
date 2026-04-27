import type { Detection, MergedGroup, MergedLabel } from '../types'

export const IOU_THRESHOLD = 0.45

function intersection(a: number[], b: number[]): number {
  const ix1 = Math.max(a[0], b[0])
  const iy1 = Math.max(a[1], b[1])
  const ix2 = Math.min(a[2], b[2])
  const iy2 = Math.min(a[3], b[3])
  const w = Math.max(0, ix2 - ix1)
  const h = Math.max(0, iy2 - iy1)
  return w * h
}

function area(b: number[]): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
}

export function boxIOU(a: number[], b: number[]): number {
  const inter = intersection(a, b)
  const union = area(a) + area(b) - inter
  return union <= 0 ? 0 : inter / union
}

/**
 * Merge overlapping detections into groups.
 * Within each group the top detection (highest score) is the representative.
 * All labels are listed sorted by score descending.
 */
export function mergeDetections(detections: Detection[]): MergedGroup[] {
  if (!detections.length) return []

  const sorted = [...detections].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  const used = new Set<string>()
  const groups: MergedGroup[] = []

  for (const det of sorted) {
    if (used.has(det.id)) continue
    used.add(det.id)

    const groupLabels: MergedLabel[] = [
      {
        label: det.display_label ?? det.label_id,
        score: det.score ?? 0,
        detectionId: det.id,
      },
    ]

    for (const other of sorted) {
      if (used.has(other.id)) continue
      if (boxIOU(det.bbox, other.bbox) >= IOU_THRESHOLD) {
        groupLabels.push({
          label: other.display_label ?? other.label_id,
          score: other.score ?? 0,
          detectionId: other.id,
        })
        used.add(other.id)
      }
    }

    // Sort by score descending (top = index 0)
    groupLabels.sort((a, b) => b.score - a.score)

    groups.push({
      id: det.id,
      bbox: det.bbox,
      label: groupLabels[0].label,
      score: groupLabels[0].score,
      labels: groupLabels,
    })
  }

  return groups
}

/** Simple hash to pick a stable color for a label string. */
const PALETTE = [
  '#f59e0b', '#38bdf8', '#34d399', '#f472b6', '#a78bfa',
  '#fb923c', '#22d3ee', '#86efac', '#fbbf24', '#818cf8',
  '#4ade80', '#60a5fa', '#f87171', '#2dd4bf',
]

export function labelColor(label: string): string {
  let h = 0
  for (let i = 0; i < label.length; i++) h = (Math.imul(31, h) + label.charCodeAt(i)) | 0
  return PALETTE[Math.abs(h) % PALETTE.length]
}

export function hexAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r},${g},${b},${alpha})`
}
