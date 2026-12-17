// Servidor de produção do Moviemate (VPS / Docker): interface compilada + API + login.
// Uso: `npm run build && npm start`. Em desenvolvimento continua `npm run dev` (Vite, sem login).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { authEnabled, handleAuth, identify } from './auth';
import { handleApi, watchProjects } from './api';
import { PROJECTS_DIR, ROOT } from './store';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const DIST = path.join(ROOT, 'dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('Interface não compilada: rode `npm run build` antes de `npm start`.');
  process.exit(1);
}
if (!authEnabled && process.env.MOVIEMATE_AUTH !== 'off') {
  console.error(
    'Sem login configurado. Defina SUPABASE_URL e SUPABASE_ANON_KEY (login pelo Supabase) e/ou MOVIEMATE_API_TOKENS.\n' +
      'Para rodar sem login (só em rede fechada), use MOVIEMATE_AUTH=off.',
  );
  process.exit(1);
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string) {
  let file = path.resolve(DIST, '.' + pathname);
  if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(DIST, 'index.html'); // rotas da interface caem no index
  }
  const ext = path.extname(file);
  res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
  // arquivos com hash no nome podem ficar em cache; o index não
  res.setHeader('Cache-Control', pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://local').pathname;
  try {
    if (pathname === '/healthz') return res.end('ok');
    if (await handleAuth(req, res, pathname)) return;
    if (pathname.startsWith('/api/') || pathname.startsWith('/files/')) {
      const who = await identify(req, res);
      if (!who) {
        res.statusCode = 401;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ error: 'faça login' }));
      }
      return handleApi(req, res, () => {
        res.statusCode = 404;
        res.end();
      });
    }
    return serveStatic(req, res, pathname);
  } catch (e: any) {
    if (!res.headersSent) res.statusCode = 500;
    res.end(String(e?.message ?? e));
  }
});

// uploads de vídeo bruto e renders longos: sem limite de tempo por pedido
server.requestTimeout = 0;
server.headersTimeout = 120_000;

watchProjects();
server.listen(PORT, HOST, () => {
  console.log(`IA Moviemate em http://${HOST}:${PORT}  ·  projetos em ${PROJECTS_DIR}  ·  login ${authEnabled ? 'ligado' : 'DESLIGADO'}`);
});
