import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type { Project } from '../shared/types';
import {
  PROJECTS_DIR,
  addSource,
  AUDIO_EXT,
  createProject,
  detectSilences,
  listProjects,
  projectDir,
  projectFile,
  readProject,
  renameProject,
  deleteProject,
  BadRequest,
  serialize,
  writeProject,
} from './store';
import { cancel, cancelSlug, clearFinished, enqueue, listJobs } from './queue';
import { frameFile, summaryText, thumbFile } from './summary';

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Serve arquivos de mídia com suporte a Range (necessário para o <video> poder buscar). */
function serveFile(req: IncomingMessage, res: ServerResponse, file: string) {
  if (!fs.existsSync(file)) return json(res, 404, { error: 'arquivo não encontrado' });
  const stat = fs.statSync(file);
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = req.headers.range;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', type);
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? Number(m[1]) : 0;
    let end = m && m[2] ? Number(m[2]) : stat.size - 1;
    if (m && !m[1] && m[2]) {
      start = stat.size - Number(m[2]);
      end = stat.size - 1;
    }
    end = Math.min(end, stat.size - 1);
    if (start >= stat.size || start > end) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(file).pipe(res);
  }
}

function safeName(name: string): string {
  const base = path.basename(name).normalize('NFD').replace(/[̀-ͯ]/g, '');
  return base.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'arquivo';
}

type Next = () => void;
type ChangeListener = (data: { slug: string; content: string }) => void;
const listeners = new Set<ChangeListener>();

/** avisa quem estiver ouvindo (interface aberta) que um project.json mudou no disco */
export function notifyProjectFile(file: string) {
  if (!file.startsWith(PROJECTS_DIR) || path.basename(file) !== 'project.json') return;
  const slug = path.basename(path.dirname(file));
  try {
    const content = fs.readFileSync(file, 'utf8');
    JSON.parse(content);
    for (const l of listeners) l({ slug, content });
  } catch {
    /* arquivo no meio de uma escrita; o próximo evento resolve */
  }
}

/** observa a pasta de projetos sem o Vite (servidor de produção) */
export function watchProjects() {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  const timers = new Map<string, NodeJS.Timeout>();
  fs.watch(PROJECTS_DIR, { recursive: true }, (_ev, name) => {
    if (!name || path.basename(String(name)) !== 'project.json') return;
    const file = path.join(PROJECTS_DIR, String(name));
    clearTimeout(timers.get(file));
    timers.set(file, setTimeout(() => notifyProjectFile(file), 150));
  });
}

export function apiPlugin(): Plugin {
  return {
    name: 'videoeditor-api',
    configureServer(server) {
      fs.mkdirSync(PROJECTS_DIR, { recursive: true });

      // Avisa a interface quando project.json muda no disco (ex.: editado pelo Claude).
      server.watcher.add(path.join(PROJECTS_DIR, '*', 'project.json'));
      listeners.add((data) => server.ws.send({ type: 'custom', event: 'project:changed', data }));
      server.watcher.on('change', notifyProjectFile);
      server.watcher.on('add', notifyProjectFile);
      server.middlewares.use(handleApi);
    },
  };
}

/** rotas /api/* e /files/*; o que não for delas segue para next() */
export async function handleApi(req: IncomingMessage, res: ServerResponse, next: Next) {
  const url = new URL(req.url ?? '/', 'http://local');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  try {
    // /files/<slug>/<caminho dentro do projeto>
    if (parts[0] === 'files' && parts.length >= 3) {
      const dir = projectDir(parts[1]);
      const file = path.resolve(dir, parts.slice(2).join('/'));
      if (!file.startsWith(dir + path.sep)) return json(res, 403, { error: 'caminho inválido' });
      return serveFile(req, res, file);
    }
    if (parts[0] !== 'api') return next();
    const method = req.method ?? 'GET';

    // avisos em tempo real (Server-Sent Events): a interface recarrega quando o Claude edita
    if (parts[1] === 'events' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(': ok\n\n');
      const l: ChangeListener = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
      listeners.add(l);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { listeners.delete(l); clearInterval(ping); });
      return;
    }

    // fila de render: GET lista, DELETE /api/queue/<id> cancela um job que ainda não começou, DELETE /api/queue limpa os prontos
    if (parts[1] === 'queue') {
      if (method === 'GET') return json(res, 200, listJobs(url.searchParams.get('slug') ?? undefined));
      if (method === 'DELETE' && parts[2]) return json(res, 200, cancel(parts[2]) ?? null);
      if (method === 'DELETE') { clearFinished(); return json(res, 200, listJobs()); }
    }

    if (parts[1] === 'projects' && parts.length === 2) {
      if (method === 'GET') return json(res, 200, listProjects());
      if (method === 'POST') {
        const { name } = JSON.parse((await readBody(req)) || '{}');
        const slug = createProject(String(name || 'Novo anúncio'));
        return json(res, 201, { slug });
      }
    }

    if (parts[1] === 'projects' && parts[2]) {
      const slug = parts[2];
      const sub = parts[3];
      if (!fs.existsSync(projectFile(slug))) return json(res, 404, { error: 'projeto não encontrado' });

      if (!sub && method === 'GET') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(fs.readFileSync(projectFile(slug), 'utf8'));
      }
      if (!sub && method === 'PATCH') {
        const { name } = JSON.parse((await readBody(req)) || '{}');
        if (typeof name !== 'string') return json(res, 400, { error: 'informe o nome' });
        return json(res, 200, { ok: true, name: renameProject(slug, name) });
      }
      if (!sub && method === 'DELETE') {
        if (cancelSlug(slug)) return json(res, 409, { error: 'há um render em andamento neste projeto; espere terminar' });
        deleteProject(slug);
        return json(res, 200, { ok: true });
      }
      if (sub === 'thumb' && method === 'GET') {
        const file = await thumbFile(readProject(slug), slug);
        if (!file) return json(res, 404, { error: 'projeto sem mídia' });
        res.setHeader('Cache-Control', 'private, max-age=60');
        return serveFile(req, res, file);
      }
      if (!sub && method === 'PUT') {
        const p = JSON.parse(await readBody(req)) as Project;
        if (p.version !== 1 || !Array.isArray(p.clips)) return json(res, 400, { error: 'projeto inválido' });
        const text = writeProject(slug, p);
        return json(res, 200, { ok: true, content: text });
      }

      // upload: corpo bruto do arquivo, nome em ?name=
      if (sub === 'upload' && method === 'POST') {
        const name = safeName(url.searchParams.get('name') ?? 'video.mp4');
        // áudio vai para media/audio/
        const isAudio = AUDIO_EXT.test(name);
        const mediaDir = path.join(projectDir(slug), 'media', isAudio ? 'audio' : '');
        fs.mkdirSync(mediaDir, { recursive: true });
        let target = name;
        let i = 2;
        while (fs.existsSync(path.join(mediaDir, target))) {
          const p = path.parse(name);
          target = `${p.name}-${i++}${p.ext}`;
        }
        await new Promise<void>((resolve, reject) => {
          const ws = fs.createWriteStream(path.join(mediaDir, target));
          req.pipe(ws);
          ws.on('finish', resolve);
          ws.on('error', reject);
        });
        const source = await addSource(slug, isAudio ? `audio/${target}` : target, url.searchParams.get('label') ?? undefined);
        return json(res, 201, { source, project: readProject(slug) });
      }

      // resumo legível (o mesmo da CLI): o Claude lê antes de editar
      if (sub === 'summary' && method === 'GET') {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        return res.end(summaryText(readProject(slug), slug));
      }

      // quadro de um ponto da timeline: ?t=segundos[&camadas=1][&width=480]
      if (sub === 'frame' && method === 'GET') {
        const time = Number(url.searchParams.get('t') ?? 0);
        const file = await frameFile(readProject(slug), slug, time, {
          camadas: url.searchParams.has('camadas'),
          width: url.searchParams.has('width') ? Number(url.searchParams.get('width')) : undefined,
        });
        return serveFile(req, res, file);
      }

      if (sub === 'silences' && method === 'POST') {
        const { sourceId, from, to, noise, min } = JSON.parse(await readBody(req));
        const p = readProject(slug);
        const src = p.sources.find((s) => s.id === sourceId);
        if (!src) return json(res, 404, { error: 'fonte não encontrada' });
        const silences = await detectSilences(path.join(projectDir(slug), src.file), { from, to, noise, min });
        return json(res, 200, { silences });
      }

      if (sub === 'render') {
        // compatível com a versão anterior: GET = último job deste projeto, POST = entra na fila
        if (method === 'GET') {
          const j = listJobs(slug)[0];
          return json(res, 200, j ?? { state: 'idle', progress: 0 });
        }
        if (method === 'POST') {
          const body = await readBody(req);
          const opts = body ? JSON.parse(body) : {};
          return json(res, 202, enqueue(slug, opts));
        }
      }

      if (sub === 'renders' && method === 'GET') {
        const dir = path.join(projectDir(slug), 'renders');
        const files = fs.existsSync(dir)
          ? fs
              .readdirSync(dir)
              .filter((f) => /\.(mp4|gif|png)$/i.test(f))
              .map((f) => ({ file: `renders/${f}`, mtime: fs.statSync(path.join(dir, f)).mtime.toISOString() }))
              .sort((a, b) => b.mtime.localeCompare(a.mtime))
          : [];
        return json(res, 200, files);
      }
    }
    return json(res, 404, { error: 'rota não encontrada' });
  } catch (e: any) {
    return json(res, e instanceof BadRequest ? 400 : 500, { error: String(e?.message ?? e) });
  }
}

export { serialize };
