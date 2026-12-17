import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { emptyProject, uid, type Project, type Source } from '../shared/types';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
/** onde ficam os projetos; na VPS, uma pasta persistente (volume do Docker) */
export const PROJECTS_DIR = path.resolve(process.env.MOVIEMATE_DATA_DIR || path.join(ROOT, 'projects'));

export function slugify(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'projeto'
  );
}

export function projectDir(slug: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new BadRequest(`slug inválido: ${slug}`);
  return path.join(PROJECTS_DIR, slug);
}

export function projectFile(slug: string): string {
  return path.join(projectDir(slug), 'project.json');
}

export function listProjects(): { slug: string; name: string; updatedAt?: string; clips: number; openNotes: number }[] {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  return fs
    .readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(PROJECTS_DIR, d.name, 'project.json')))
    .map((d) => {
      const p = readProject(d.name);
      return {
        slug: d.name,
        name: p.name,
        updatedAt: p.updatedAt,
        clips: p.clips.length,
        openNotes: p.notes.filter((n) => n.status === 'open').length,
      };
    })
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
}

export function readProject(slug: string): Project {
  return JSON.parse(fs.readFileSync(projectFile(slug), 'utf8')) as Project;
}

export function serialize(p: Project): string {
  return JSON.stringify(p, null, 2) + '\n';
}

export function writeProject(slug: string, p: Project, touch = true): string {
  if (touch) p.updatedAt = new Date().toISOString();
  const text = serialize(p);
  const file = projectFile(slug);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return text;
}

export function createProject(name: string, slug = slugify(name)): string {
  let s = slug;
  let i = 2;
  while (fs.existsSync(projectDir(s))) s = `${slug}-${i++}`;
  fs.mkdirSync(path.join(projectDir(s), 'media'), { recursive: true });
  fs.mkdirSync(path.join(projectDir(s), 'renders'), { recursive: true });
  writeProject(s, emptyProject(name));
  return s;
}

/** renomeia só o nome exibido (o slug e a pasta não mudam) */
export function renameProject(slug: string, name: string): string {
  const n = name.trim();
  if (!n) throw new BadRequest('o nome não pode ficar vazio');
  if (n.length > 120) throw new BadRequest('o nome pode ter até 120 caracteres');
  const p = readProject(slug);
  p.name = n;
  writeProject(slug, p);
  return n;
}

/** apaga a pasta inteira do projeto (vídeos, renders, quadros); o caminho tem de ficar dentro de PROJECTS_DIR */
export function deleteProject(slug: string): void {
  const dir = path.resolve(projectDir(slug));
  if (path.dirname(dir) !== PROJECTS_DIR || dir === PROJECTS_DIR) throw new BadRequest('caminho inválido');
  fs.rmSync(dir, { recursive: true, force: true });
}

export class BadRequest extends Error {}

export function run(cmd: string, args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ stdout, stderr, code: code ?? 1 }));
  });
}

export async function probe(file: string): Promise<Omit<Source, 'id' | 'file' | 'label'>> {
  const r = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  if (r.code !== 0) throw new Error(`ffprobe falhou: ${r.stderr}`);
  const info = JSON.parse(r.stdout);
  const v = info.streams.find((s: any) => s.codec_type === 'video');
  const a = info.streams.find((s: any) => s.codec_type === 'audio');
  if (!v) throw new Error('arquivo sem trilha de vídeo');
  let width = v.width;
  let height = v.height;
  // vídeos de celular gravados em pé costumam vir com rotação nos metadados
  const rot = Math.abs(
    Number(v.tags?.rotate ?? v.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? 0),
  );
  if (rot === 90 || rot === 270) [width, height] = [height, width];
  // alfa: pix_fmt com canal 'a' (yuva420p, argb, rgba…) ou webm VP9 com a tag alpha_mode (o ffprobe mostra yuv420p)
  const hasAlpha = /^(yuva|argb|rgba|bgra|abgr|gbrap|ya)/.test(String(v.pix_fmt ?? '')) || String(v.tags?.alpha_mode ?? v.tags?.ALPHA_MODE ?? '') === '1';
  const [n, d] = String(v.avg_frame_rate || v.r_frame_rate || '30/1').split('/').map(Number);
  return {
    duration: Number(info.format.duration ?? v.duration ?? 0),
    width,
    height,
    fps: d ? Math.round((n / d) * 100) / 100 : 30,
    hasAudio: !!a,
    ...(hasAlpha ? { hasAlpha: true } : {}),
  };
}

/** Registra um arquivo que já está em projects/<slug>/media como fonte do projeto. */
const IMAGE_EXT = /\.(png|jpe?g|webp|svg)$/i;
export const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|oga|flac)$/i;

/** áudio: só a duração (a faixa não tem imagem) */
async function probeAudio(abs: string): Promise<Omit<Source, 'id' | 'file' | 'label'>> {
  const r = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', abs]);
  if (r.code !== 0) throw new Error(`ffprobe falhou: ${r.stderr}`);
  const info = JSON.parse(r.stdout);
  if (!info.streams.some((x: any) => x.codec_type === 'audio')) throw new Error('arquivo sem trilha de áudio');
  return { duration: Number(info.format.duration ?? 0), width: 0, height: 0, fps: 0, hasAudio: true, kind: 'audio' };
}

/** imagem (para camadas): largura e altura pelo ffprobe; SVG pelo próprio arquivo */
async function probeImage(abs: string): Promise<Omit<Source, 'id' | 'file' | 'label'>> {
  let width = 1000, height = 1000;
  if (/\.svg$/i.test(abs)) {
    const txt = fs.readFileSync(abs, 'utf8');
    const vb = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(txt);
    const w = /\swidth="([\d.]+)/.exec(txt), h = /\sheight="([\d.]+)/.exec(txt);
    width = Number(w?.[1] ?? vb?.[1] ?? 1000); height = Number(h?.[1] ?? vb?.[2] ?? 1000);
  } else {
    const r = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', abs]);
    const v = r.code === 0 ? JSON.parse(r.stdout).streams?.[0] : null;
    if (v) { width = v.width; height = v.height; }
  }
  return { duration: 0, width, height, fps: 0, hasAudio: false, kind: 'image' };
}

export async function addSource(slug: string, fileName: string, label?: string): Promise<Source> {
  const rel = path.posix.join('media', fileName);
  const abs = path.join(projectDir(slug), rel);
  const meta = IMAGE_EXT.test(fileName) ? await probeImage(abs) : AUDIO_EXT.test(fileName) ? await probeAudio(abs) : await probe(abs);
  const silences = meta.hasAudio && meta.kind !== 'audio' ? await detectSilences(abs).catch(() => []) : [];
  const p = readProject(slug);
  const existing = p.sources.find((s) => s.file === rel);
  const source: Source = {
    id: existing?.id ?? uid('s'),
    file: rel,
    label: label ?? existing?.label ?? path.parse(fileName).name,
    ...meta,
    silences: silences.map((s) => ({ start: Math.round(s.start * 1000) / 1000, end: Math.round(s.end * 1000) / 1000 })),
  };
  p.sources = existing ? p.sources.map((s) => (s.id === source.id ? source : s)) : [...p.sources, source];
  writeProject(slug, p);
  return source;
}

export async function detectSilences(
  file: string,
  opts: { noise?: number; min?: number; from?: number; to?: number } = {},
): Promise<{ start: number; end: number }[]> {
  const noise = opts.noise ?? -35;
  const min = opts.min ?? 0.4;
  const args = ['-hide_banner', '-nostats'];
  if (opts.from) args.push('-ss', String(opts.from));
  if (opts.to) args.push('-to', String(opts.to));
  args.push('-i', file, '-vn', '-af', `silencedetect=noise=${noise}dB:d=${min}`, '-f', 'null', '-');
  const r = await run('ffmpeg', args);
  const base = opts.from ?? 0;
  const out: { start: number; end: number }[] = [];
  let cur: number | null = null;
  for (const line of r.stderr.split('\n')) {
    const s = line.match(/silence_start: (-?[\d.]+)/);
    const e = line.match(/silence_end: ([\d.]+)/);
    if (s) cur = Math.max(0, Number(s[1])) + base;
    if (e && cur !== null) {
      out.push({ start: cur, end: Number(e[1]) + base });
      cur = null;
    }
  }
  if (cur !== null && opts.to) out.push({ start: cur, end: opts.to });
  return out;
}
