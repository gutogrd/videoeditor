// Onde o projeto vive. Dois modos com a mesma interface:
//  - local:    API do Vite (npm run dev), arquivos em projects/<slug>/, render com FFmpeg
//  - artifact: página publicada no Claude; projeto no banco da página (o Claude lê e escreve
//              pelas ferramentas dele), mídia publicada junto com a página, render pedido no chat
import type { Project, Source } from '../shared/types';
import { api, fileUrl, thumbUrl, type ProjectSummary, type RenderJob, type RenderOpts } from './api';

export type { ProjectSummary, RenderJob, RenderOpts };
export interface RenderFile {
  file: string;
  url: string;
  mtime: string;
}

export interface Backend {
  mode: 'local' | 'artifact';
  list(): Promise<ProjectSummary[]>;
  create(name: string): Promise<string>;
  /** só no servidor (modo local) */
  rename?(slug: string, name: string): Promise<void>;
  remove?(slug: string): Promise<void>;
  thumb?(slug: string, version?: string): string;
  load(slug: string): Promise<Project>;
  save(slug: string, p: Project): Promise<void>;
  /** chamado quando o projeto muda fora desta tela */
  subscribe(slug: string, cb: (content: string) => void): () => void;
  mediaUrl(slug: string, rel: string): string;
  silences(slug: string, p: Project, sourceId: string, from: number, to: number): Promise<{ start: number; end: number }[]>;
  renders(slug: string): Promise<RenderFile[]>;
  canUpload: boolean;
  upload(slug: string, file: File, onProgress: (x: number) => void): Promise<{ source: Source; project: Project }>;
  canRender: boolean;
  /** coloca um render na fila */
  render(slug: string, opts?: RenderOpts): Promise<RenderJob>;
  queue(slug?: string): Promise<RenderJob[]>;
  cancel(id: string): Promise<unknown>;
  clearQueue(): Promise<unknown>;
}

/* ---------------- local ---------------- */

const local: Backend = {
  mode: 'local',
  list: api.list,
  create: async (name) => (await api.create(name)).slug,
  rename: async (slug, name) => {
    await api.rename(slug, name);
  },
  remove: async (slug) => {
    await api.remove(slug);
  },
  thumb: thumbUrl,
  load: api.get,
  save: async (slug, p) => {
    await api.save(slug, p);
  },
  subscribe(slug, cb) {
    const h = (data: { slug: string; content: string }) => data.slug === slug && cb(data.content);
    const hot = import.meta.hot;
    if (hot) {
      // `npm run dev`: o próprio Vite avisa
      hot.on('project:changed', h);
      return () => hot.off?.('project:changed', h);
    }
    // servidor de produção (VPS): Server-Sent Events; o navegador reconecta sozinho
    const es = new EventSource('/api/events');
    es.onmessage = (e) => {
      try {
        h(JSON.parse(e.data));
      } catch {
        /* aviso incompleto */
      }
    };
    return () => es.close();
  },
  mediaUrl: fileUrl,
  silences: async (slug, _p, sourceId, from, to) => (await api.silences(slug, { sourceId, from, to })).silences,
  renders: async (slug) => (await api.renders(slug)).map((r) => ({ ...r, url: fileUrl(slug, r.file) })),
  canUpload: true,
  upload: api.upload,
  canRender: true,
  render: api.render,
  queue: api.queue,
  cancel: api.cancel,
  clearQueue: api.clearQueue,
};

/* ---------------- artifact ---------------- */

declare global {
  interface Window {
    claude?: { use(name: string): Promise<any> };
  }
}

let dbPromise: Promise<any> | null = null;
function db(): Promise<any> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('banco da página indisponível (faça login no Claude)')), 15000);
      const tryUse = () => {
        if (!window.claude?.use) return setTimeout(tryUse, 100);
        window.claude.use('db').then(
          (d) => {
            clearTimeout(t);
            d ? resolve(d) : reject(new Error('banco da página indisponível'));
          },
          (e) => {
            clearTimeout(t);
            reject(e);
          },
        );
      };
      tryUse();
    });
  }
  return dbPromise;
}

const docData = (snap: any) => (snap && snap.exists ? snap.data() : null);

const artifact: Backend = {
  mode: 'artifact',
  async list() {
    const d = await db();
    const snap = await d.collection('projects').get();
    return snap.docs
      .map((s: any) => {
        const x = s.data();
        let clips = 0;
        let openNotes = 0;
        try {
          const p = JSON.parse(x.content) as Project;
          clips = p.clips.length;
          openNotes = p.notes.filter((n) => n.status === 'open').length;
        } catch {
          /* ignora */
        }
        return { slug: s.id ?? String(s.ref?.id ?? ''), name: x.name, updatedAt: x.updatedAt, clips, openNotes };
      })
      .sort((a: ProjectSummary, b: ProjectSummary) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  },
  async create() {
    throw new Error('Para criar um projeto, peça ao Claude no chat e envie os vídeos por lá.');
  },
  async load(slug) {
    const d = await db();
    const x = docData(await d.doc(`projects/${slug}`).get());
    if (!x) throw new Error('projeto não encontrado');
    return JSON.parse(x.content);
  },
  async save(slug, p) {
    const d = await db();
    const updatedAt = new Date().toISOString();
    await d.doc(`projects/${slug}`).set({ name: p.name, updatedAt, content: JSON.stringify({ ...p, updatedAt }) });
  },
  subscribe(slug, cb) {
    let unsub: (() => void) | null = null;
    let dead = false;
    db().then((d) => {
      if (dead) return;
      unsub = d.doc(`projects/${slug}`).onSnapshot(
        (snap: any) => {
          const x = docData(snap);
          if (x && !snap.metadata?.hasPendingWrites) cb(x.content);
        },
        () => {},
      );
    });
    return () => {
      dead = true;
      unsub?.();
    };
  },
  mediaUrl: (slug, rel) => `projects/${slug}/${rel.split('/').map(encodeURIComponent).join('/')}`,
  async silences(_slug, p, sourceId, from, to) {
    const src = p.sources.find((s) => s.id === sourceId);
    return (src?.silences ?? []).filter((s) => s.end > from && s.start < to).map((s) => ({ start: Math.max(s.start, from), end: Math.min(s.end, to) }));
  },
  async renders(slug) {
    const d = await db();
    const x = docData(await d.doc(`renders/${slug}`).get());
    const items: { file: string; createdAt: string }[] = x?.items ?? [];
    return items
      .map((r) => ({ file: r.file, mtime: r.createdAt, url: `projects/${slug}/${r.file}` }))
      .sort((a, b) => b.mtime.localeCompare(a.mtime));
  },
  canUpload: false,
  async upload() {
    throw new Error('Envie os vídeos pelo chat do Claude.');
  },
  canRender: false,
  async render() {
    return { state: 'idle', progress: 0 };
  },
  async queue() {
    return [];
  },
  async cancel() {},
  async clearQueue() {},
};

export const backend: Backend = import.meta.env.MODE === 'artifact' ? artifact : local;
