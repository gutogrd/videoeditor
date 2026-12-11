import type { Project, Source } from '../shared/types';

async function j<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body as T;
}

export interface ProjectSummary {
  slug: string;
  name: string;
  updatedAt?: string;
  clips: number;
  openNotes: number;
}

/** opções de saída da fila de render */
export interface RenderOpts {
  format?: 'mp4' | 'gif' | 'png';
  crf?: number;
  from?: number;
  to?: number;
}

export interface RenderJob {
  id?: string;
  slug?: string;
  name?: string;
  options?: RenderOpts;
  state: 'idle' | 'queued' | 'running' | 'done' | 'error' | 'canceled';
  progress: number;
  output?: string;
  error?: string;
  createdAt?: string;
}

export const api = {
  list: () => fetch('/api/projects').then((r) => j<ProjectSummary[]>(r)),
  create: (name: string) =>
    fetch('/api/projects', { method: 'POST', body: JSON.stringify({ name }) }).then((r) => j<{ slug: string }>(r)),
  get: (slug: string) => fetch(`/api/projects/${slug}`).then((r) => j<Project>(r)),
  save: (slug: string, p: Project) =>
    fetch(`/api/projects/${slug}`, { method: 'PUT', body: JSON.stringify(p) }).then((r) => j<{ content: string }>(r)),
  silences: (slug: string, body: { sourceId: string; from?: number; to?: number; noise?: number; min?: number }) =>
    fetch(`/api/projects/${slug}/silences`, { method: 'POST', body: JSON.stringify(body) }).then((r) =>
      j<{ silences: { start: number; end: number }[] }>(r),
    ),
  render: (slug: string, opts: RenderOpts = {}) => fetch(`/api/projects/${slug}/render`, { method: 'POST', body: JSON.stringify(opts) }).then((r) => j<RenderJob>(r)),
  queue: (slug?: string) => fetch(`/api/queue${slug ? `?slug=${encodeURIComponent(slug)}` : ''}`).then((r) => j<RenderJob[]>(r)),
  cancel: (id: string) => fetch(`/api/queue/${id}`, { method: 'DELETE' }).then((r) => j<RenderJob | null>(r)),
  clearQueue: () => fetch('/api/queue', { method: 'DELETE' }).then((r) => j<RenderJob[]>(r)),
  renders: (slug: string) => fetch(`/api/projects/${slug}/renders`).then((r) => j<{ file: string; mtime: string }[]>(r)),
  upload: (slug: string, file: File, onProgress: (x: number) => void) =>
    new Promise<{ source: Source; project: Project }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/projects/${slug}/upload?name=${encodeURIComponent(file.name)}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        const body = JSON.parse(xhr.responseText || '{}');
        xhr.status < 300 ? resolve(body) : reject(new Error(body.error ?? `HTTP ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error('falha no upload'));
      xhr.send(file);
    }),
};

export const fileUrl = (slug: string, rel: string) => `/files/${slug}/${rel.split('/').map(encodeURIComponent).join('/')}`;
