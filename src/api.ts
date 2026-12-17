import type { Project, Source } from '../shared/types';

/** a sessão venceu ou não existe (servidor da VPS): a interface mostra o login por cima */
export const askLogin = () => window.dispatchEvent(new Event('moviemate:login'));

async function j<T>(r: Response): Promise<T> {
  if (r.status === 401) askLogin();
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

export interface AuthState {
  /** false = servidor sem login (modo local) */
  auth: boolean;
  email: string | null;
}

export const auth = {
  /** null = precisa de login */
  me: async (): Promise<AuthState | null> => {
    const r = await fetch('/api/auth/me', { cache: 'no-store' });
    if (r.status === 401) return null;
    if (!r.ok) return { auth: false, email: null }; // `npm run dev`: sem rota de login
    return r.json();
  },
  login: async (email: string, password: string): Promise<AuthState> => {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
    return body;
  },
  logout: () => fetch('/api/auth/logout', { method: 'POST' }),
};

export const api = {
  list: () => fetch('/api/projects').then((r) => j<ProjectSummary[]>(r)),
  create: (name: string) =>
    fetch('/api/projects', { method: 'POST', body: JSON.stringify({ name }) }).then((r) => j<{ slug: string }>(r)),
  rename: (slug: string, name: string) =>
    fetch(`/api/projects/${slug}`, { method: 'PATCH', body: JSON.stringify({ name }) }).then((r) => j<{ name: string }>(r)),
  remove: (slug: string) => fetch(`/api/projects/${slug}`, { method: 'DELETE' }).then((r) => j<{ ok: boolean }>(r)),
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
        if (xhr.status === 401) askLogin();
        const body = JSON.parse(xhr.responseText || '{}');
        xhr.status < 300 ? resolve(body) : reject(new Error(body.error ?? `HTTP ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error('falha no upload'));
      xhr.send(file);
    }),
};

export const thumbUrl = (slug: string, v?: string) => `/api/projects/${slug}/thumb${v ? `?v=${encodeURIComponent(v)}` : ''}`;

export const fileUrl = (slug: string, rel: string) => `/files/${slug}/${rel.split('/').map(encodeURIComponent).join('/')}`;
