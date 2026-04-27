import type { Upload, Frame, AnnotationEditRecord } from './types'

const BASE = '/api'

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${BASE}${path}`)
  if (!r.ok) throw new Error(`GET ${path} → ${r.status}`)
  return r.json() as Promise<T>
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`POST ${path} → ${r.status}`)
  return r.json() as Promise<T>
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${BASE}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`PUT ${path} → ${r.status}`)
  return r.json() as Promise<T>
}

async function del<T>(path: string): Promise<T> {
  const r = await fetch(`${BASE}${path}`, { method: 'DELETE' })
  if (!r.ok) throw new Error(`DELETE ${path} → ${r.status}`)
  return r.json() as Promise<T>
}

export const api = {
  listUploads: () => get<Upload[]>('/uploads'),

  uploadLocalImages: async (files: File[]): Promise<{ upload_id: string; frame_count: number; name: string }> => {
    const form = new FormData()
    files.forEach(f => form.append('files', f))
    const r = await fetch(`${BASE}/uploads/local`, { method: 'POST', body: form })
    if (!r.ok) throw new Error(`Upload failed: ${r.status}`)
    return r.json()
  },

  deleteLocalUpload: (uploadId: string) =>
    del<{ ok: boolean }>(`/uploads/local/${uploadId}`),

  getUploadFrames: (uploadId: string) =>
    get<Frame[]>(`/uploads/${uploadId}/frames`),

  getFrameImageUrl: (frameId: string) =>
    `${BASE}/frames/${frameId}/image`,

  getFrameAnnotations: (frameId: string) =>
    get<AnnotationEditRecord[]>(`/frames/${frameId}/annotations`),

  saveAnnotation: (body: {
    frame_id: string
    upload_id: string
    detection_id?: string | null
    action: string
    label?: string | null
    score?: number | null
    bbox?: number[] | null
  }) => post<{ id: string; action: string }>('/annotations', body),

  updateAnnotation: (annotationId: string, body: {
    frame_id: string
    upload_id: string
    detection_id?: string | null
    action: string
    label?: string | null
    bbox?: number[] | null
  }) => put<{ id: string }>(`/annotations/${annotationId}`, body),

  deleteAnnotation: (annotationId: string) =>
    del<{ ok: boolean }>(`/annotations/${annotationId}`),

  restoreFrame: (frameId: string) =>
    del<{ ok: boolean }>(`/frames/${frameId}/annotations`),

  exportUpload: (uploadId: string) =>
    get<unknown>(`/uploads/${uploadId}/export`),
}
