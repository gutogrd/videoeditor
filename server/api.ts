import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type { Project } from '../shared/types';
import {
  PROJECTS_DIR,
  addSource,
  createProject,
  detectSilences,
  listProjects,
  projectDir,
  projectFile,
  readProject,
  serialize,
  writeProject,
} from './store';
import { renderProject, type RenderJob } from './render';

const jobs = new Map<string, RenderJob>();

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

export function apiPlugin(): Plugin {
  return {
    name: 'videoeditor-api',
    configureServer(server) {
      fs.mkdirSync(PROJECTS_DIR, { recursive: true });

      // Avisa a interface quando project.json muda no disco (ex.: editado pelo Claude).
      server.watcher.add(path.join(PROJECTS_DIR, '*', 'project.json'));
      const notify = (file: string) => {
        if (!file.startsWith(PROJECTS_DIR) || path.basename(file) !== 'project.json') return;
        const slug = path.basename(path.dirname(file));
        try {
          const content = fs.readFileSync(file, 'utf8');
          JSON.parse(content);
          server.ws.send({ type: 'custom', event: 'project:changed', data: { slug, content } });
        } catch {
          /* arquivo no meio de uma escrita; o próximo evento resolve */
        }
      };
      server.watcher.on('change', notify);
      server.watcher.on('add', notify);

      server.middlewares.use(async (req, res, next) => {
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
            if (!sub && method === 'PUT') {
              const p = JSON.parse(await readBody(req)) as Project;
              if (p.version !== 1 || !Array.isArray(p.clips)) return json(res, 400, { error: 'projeto inválido' });
              const text = writeProject(slug, p);
              return json(res, 200, { ok: true, content: text });
            }

            // upload: corpo bruto do arquivo, nome em ?name=
            if (sub === 'upload' && method === 'POST') {
              const name = safeName(url.searchParams.get('name') ?? 'video.mp4');
              const mediaDir = path.join(projectDir(slug), 'media');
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
              const source = await addSource(slug, target, url.searchParams.get('label') ?? undefined);
              return json(res, 201, { source, project: readProject(slug) });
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
              if (method === 'GET') return json(res, 200, jobs.get(slug) ?? { state: 'idle', progress: 0 });
              if (method === 'POST') {
                if (jobs.get(slug)?.state === 'running') return json(res, 409, { error: 'já está renderizando' });
                const p = readProject(slug);
                const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                const rel = `renders/${slug}-${stamp}.mp4`;
                const job: RenderJob = { state: 'running', progress: 0, output: rel, startedAt: new Date().toISOString() };
                jobs.set(slug, job);
                renderProject(p, projectDir(slug), path.join(projectDir(slug), rel), (x) => (job.progress = x))
                  .then(() => {
                    job.state = 'done';
                    job.finishedAt = new Date().toISOString();
                  })
                  .catch((e) => {
                    job.state = 'error';
                    job.error = String(e.message ?? e);
                  });
                return json(res, 202, job);
              }
            }

            if (sub === 'renders' && method === 'GET') {
              const dir = path.join(projectDir(slug), 'renders');
              const files = fs.existsSync(dir)
                ? fs
                    .readdirSync(dir)
                    .filter((f) => f.endsWith('.mp4'))
                    .map((f) => ({ file: `renders/${f}`, mtime: fs.statSync(path.join(dir, f)).mtime.toISOString() }))
                    .sort((a, b) => b.mtime.localeCompare(a.mtime))
                : [];
              return json(res, 200, files);
            }
          }
          return json(res, 404, { error: 'rota não encontrada' });
        } catch (e: any) {
          return json(res, 500, { error: String(e?.message ?? e) });
        }
      });
    },
  };
}

export { serialize };
