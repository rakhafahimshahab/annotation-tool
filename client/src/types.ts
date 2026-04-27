export interface Detection {
  id: string
  frame_id: string
  bbox: [number, number, number, number]  // [x1, y1, x2, y2] pixels
  label_id: string
  display_label: string | null
  score: number | null
  status: string
  taxon?: string | null
}

export interface Frame {
  id: string
  upload_id: string
  project_id: string
  source_filename: string | null
  frame_gcs_uri: string
  status: string
  detections: Detection[]
}

export interface Upload {
  id: string
  project_id: string
  upload_type: string
  status: string
  frame_count: number
  created_at: string
  source_filename: string | null
  projects?: { name: string } | null
}

export interface MergedLabel {
  label: string
  score: number
  detectionId: string
}

export interface MergedGroup {
  /** id = top detection id (highest score) */
  id: string
  bbox: [number, number, number, number]
  label: string
  score: number | null
  labels: MergedLabel[]  // sorted by score desc, index 0 = top
}

export interface AnnotationBox {
  id: string                             // detection id, or local uuid for drawn
  detectionId: string | null             // null for drawn boxes
  bbox: [number, number, number, number]
  label: string
  score: number | null
  isDeleted: boolean
  isDrawn: boolean
  mergedLabels: MergedLabel[]            // other labels merged into this box
  annotationId?: string                  // server-side annotation_edit id (for drawn)
}

export interface AnnotationEditRecord {
  id: string
  frame_id: string
  upload_id: string
  detection_id: string | null
  action: 'delete' | 'edit' | 'draw'
  label: string | null
  score: number | null
  bbox: [number, number, number, number] | null
}
