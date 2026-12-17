// Login do Moviemate na VPS, pelo Supabase Auth (o mesmo Supabase que os outros apps da GC usam).
// O navegador nunca fala com o Supabase: o servidor confere e-mail e senha, guarda a sessão em
// cookies HttpOnly e valida o token a cada pedido (com cache curto). Assim vídeos, renders e a API
// ficam protegidos, inclusive <video src> e downloads, que não mandam cabeçalho.
// Integrações (Claude, n8n) usam `Authorization: Bearer <token>` com um token de MOVIEMATE_API_TOKENS.
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const SUPABASE_URL = (process.env.SUPABASE_URL ?? '').replace(/\/+$/, '');
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const API_TOKENS = (process.env.MOVIEMATE_API_TOKENS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s.length >= 24);
/** e-mails liberados: lista separada por vírgula; "@dominio.com" libera o domínio todo; vazio = qualquer usuário do Supabase */
const ALLOWED = (process.env.MOVIEMATE_ALLOWED_EMAILS ?? '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

export const authEnabled = !!SUPABASE_URL || API_TOKENS.length > 0;

export interface Who {
  email: string;
  via: 'session' | 'token';
}

const AT = 'mm_at';
const RT = 'mm_rt';

function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isHttps(req: IncomingMessage) {
  return req.headers['x-forwarded-proto'] === 'https' || (req.socket as { encrypted?: boolean }).encrypted === true;
}

function setSession(req: IncomingMessage, res: ServerResponse, s: { access_token: string; refresh_token: string; expires_in: number } | null) {
  const base = `Path=/; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`;
  const list = s
    ? [`${AT}=${encodeURIComponent(s.access_token)}; Max-Age=${Math.max(60, s.expires_in)}; ${base}`, `${RT}=${encodeURIComponent(s.refresh_token)}; Max-Age=${60 * 60 * 24 * 30}; ${base}`]
    : [`${AT}=; Max-Age=0; ${base}`, `${RT}=; Max-Age=0; ${base}`];
  res.setHeader('Set-Cookie', list);
}

async function gotrue(pathname: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1${pathname}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      apikey: ANON_KEY,
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data = (await r.json().catch(() => ({}))) as Record<string, any>;
  return { ok: r.ok, status: r.status, data };
}

function allowed(email: string) {
  if (!ALLOWED.length) return true;
  const e = email.toLowerCase();
  return ALLOWED.some((a) => (a.startsWith('@') ? e.endsWith(a) : e === a));
}

function tokenOk(t: string) {
  const b = Buffer.from(t);
  return API_TOKENS.some((k) => {
    const kb = Buffer.from(k);
    return kb.length === b.length && timingSafeEqual(kb, b);
  });
}

// cache de tokens já validados no Supabase (evita uma ida ao Supabase por vídeo/quadro)
const cache = new Map<string, { email: string; until: number }>();

async function userFor(token: string): Promise<string | null> {
  const hit = cache.get(token);
  if (hit && hit.until > Date.now()) return hit.email;
  if (!SUPABASE_URL) return null;
  const r = await gotrue('/user', { token });
  const email = r.ok ? String(r.data.email ?? '') : '';
  if (!email) {
    cache.delete(token);
    return null;
  }
  if (cache.size > 500) cache.clear();
  cache.set(token, { email, until: Date.now() + 60_000 });
  return email;
}

/** quem está fazendo o pedido; renova a sessão quando o token de acesso venceu */
export async function identify(req: IncomingMessage, res: ServerResponse): Promise<Who | null> {
  if (!authEnabled) return { email: 'local', via: 'session' };
  const h = req.headers.authorization ?? '';
  if (h.startsWith('Bearer ')) {
    const t = h.slice(7).trim();
    if (tokenOk(t)) return { email: 'integração', via: 'token' };
    const email = await userFor(t);
    return email && allowed(email) ? { email, via: 'token' } : null;
  }
  const c = cookies(req);
  if (c[AT]) {
    const email = await userFor(c[AT]);
    if (email) return allowed(email) ? { email, via: 'session' } : null;
  }
  if (c[RT] && SUPABASE_URL) {
    const r = await gotrue('/token?grant_type=refresh_token', { body: { refresh_token: c[RT] } });
    if (r.ok && r.data.access_token) {
      setSession(req, res, r.data as any);
      const email = String(r.data.user?.email ?? '');
      if (email && allowed(email)) {
        cache.set(r.data.access_token, { email, until: Date.now() + 60_000 });
        return { email, via: 'session' };
      }
    }
    setSession(req, res, null);
  }
  return null;
}

// limite simples de tentativas de login por IP (10 a cada 10 min)
const attempts = new Map<string, { n: number; since: number }>();
function tooMany(ip: string) {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || now - a.since > 10 * 60_000) {
    attempts.set(ip, { n: 1, since: now });
    return false;
  }
  a.n++;
  return a.n > 10;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new Error('pedido grande demais');
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

/** /api/auth/login, /api/auth/logout e /api/auth/me; devolve false se a rota não for de login */
export async function handleAuth(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  if (!pathname.startsWith('/api/auth/')) return false;
  const route = pathname.slice('/api/auth/'.length);
  try {
    if (route === 'me') {
      if (!authEnabled) return send(res, 200, { email: null, auth: false }), true;
      const who = await identify(req, res);
      return send(res, who ? 200 : 401, who ? { email: who.email, auth: true } : { error: 'faça login', auth: true }), true;
    }
    if (route === 'login' && req.method === 'POST') {
      if (!SUPABASE_URL) return send(res, 400, { error: 'login pelo Supabase não configurado (SUPABASE_URL)' }), true;
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
      if (tooMany(ip)) return send(res, 429, { error: 'muitas tentativas; espere alguns minutos' }), true;
      const { email, password } = await body(req);
      if (!email || !password) return send(res, 400, { error: 'informe e-mail e senha' }), true;
      const r = await gotrue('/token?grant_type=password', { body: { email: String(email).trim(), password: String(password) } });
      if (!r.ok || !r.data.access_token) return send(res, 401, { error: 'e-mail ou senha incorretos' }), true;
      const who = String(r.data.user?.email ?? email);
      if (!allowed(who)) return send(res, 403, { error: 'este usuário não tem acesso ao Moviemate' }), true;
      setSession(req, res, r.data as any);
      cache.set(r.data.access_token, { email: who, until: Date.now() + 60_000 });
      attempts.delete(ip);
      return send(res, 200, { email: who, auth: true }), true;
    }
    if (route === 'logout' && req.method === 'POST') {
      const at = cookies(req)[AT];
      if (at) {
        cache.delete(at);
        if (SUPABASE_URL) await gotrue('/logout', { method: 'POST', token: at }).catch(() => {});
      }
      setSession(req, res, null);
      return send(res, 200, { ok: true }), true;
    }
    return send(res, 404, { error: 'rota não encontrada' }), true;
  } catch (e: any) {
    return send(res, 500, { error: String(e?.message ?? e) }), true;
  }
}
