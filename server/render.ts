import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Project, TextOverlay } from '../shared/types';
import { clipLength, effectiveTransition, totalDuration } from '../shared/timeline';

const FONT_CANDIDATES = [
  '/usr/share/fonts/opentype/inter/Inter-Bold.otf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/Library/Fonts/Arial Bold.ttf',
  'C:/Windows/Fonts/arialbd.ttf',
  'C:/Windows/Fonts/segoeuib.ttf',
];

export function findFont(): string | null {
  const local = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'fonts');
  if (fs.existsSync(local)) {
    const f = fs.readdirSync(local).find((n) => /\.(ttf|otf)$/i.test(n));
    if (f) return path.join(local, f);
  }
  return FONT_CANDIDATES.find((f) => fs.existsSync(f)) ?? null;
}

/** Escapa um caminho para uso como valor de opção dentro de um filtergraph. */
function filterPath(p: string): string {
  return `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;
}

const n = (x: number) => x.toFixed(3);

export interface RenderPlan {
  args: string[];
  duration: number;
  tempFiles: string[];
}

export function buildRender(project: Project, dir: string, outFile: string): RenderPlan {
  const { width: W, height: H, fps } = project.format;
  if (!project.clips.length) throw new Error('a timeline está vazia');

  const args: string[] = ['-y', '-hide_banner'];
  const filters: string[] = [];
  const tempFiles: string[] = [];

  project.clips.forEach((clip, k) => {
    const src = project.sources.find((s) => s.id === clip.sourceId);
    if (!src) throw new Error(`trecho ${clip.id}: fonte ${clip.sourceId} não existe`);
    const len = clipLength(clip);
    if (len <= 0.04) throw new Error(`trecho ${clip.id} (${clip.name ?? ''}) tem duração zero`);
    args.push('-ss', n(clip.in), '-t', n(len + 0.2), '-i', path.join(dir, src.file));

    const z = Math.max(1, clip.zoom ?? 1);
    const zTo = clip.zoomTo !== undefined ? Math.max(1, clip.zoomTo) : undefined;
    const progressive = zTo !== undefined && Math.abs(zTo - z) > 0.001;
    const base = (zz: number) =>
      (clip.fit ?? 'cover') === 'cover'
        ? `scale=${Math.round(W * zz)}:${Math.round(H * zz)}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${W}:${H}`
        : `scale=${Math.round(W * zz)}:${Math.round(H * zz)}:force_original_aspect_ratio=decrease:force_divisible_by=2,crop='min(iw,${W})':'min(ih,${H})',pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`;
    // zoom progressivo: enquadra em 1x, dobra a resolução (movimento suave, sem tremer) e usa zoompan quadro a quadro
    const frames = Math.max(2, Math.round(len * fps));
    const fit = progressive
      ? `${base(1)},scale=${W * 2}:${H * 2}:flags=bicubic,zoompan=z='${z}+(${n(zTo! - z)})*min(on/${frames - 1},1)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${W}x${H}:fps=${fps}`
      : base(z);
    filters.push(
      `[${k}:v]setpts=PTS-STARTPTS,fps=${fps},${fit},setsar=1,format=yuv420p,` +
        `tpad=stop_mode=clone:stop_duration=1,trim=duration=${n(len)},setpts=PTS-STARTPTS,settb=AVTB[v${k}]`,
    );
    const vol = clip.volume ?? 1;
    if (src.hasAudio) {
      filters.push(
        `[${k}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `volume=${vol},apad,atrim=duration=${n(len)},asetpts=PTS-STARTPTS[a${k}]`,
      );
    } else {
      filters.push(
        `anullsrc=r=48000:cl=stereo,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${n(len)}[a${k}]`,
      );
    }
  });

  // junta os trechos, um a um: concat para corte seco, xfade/acrossfade para transições
  let v = 'v0';
  let a = 'a0';
  let acc = clipLength(project.clips[0]);
  for (let k = 1; k < project.clips.length; k++) {
    const clip = project.clips[k];
    const td = effectiveTransition(project.clips[k - 1], clip);
    const nv = `vx${k}`;
    const na = `ax${k}`;
    if (td <= 0) {
      filters.push(`[${v}][${a}][v${k}][a${k}]concat=n=2:v=1:a=1[${nv}][${na}]`);
      acc += clipLength(clip);
    } else {
      filters.push(
        `[${v}][v${k}]xfade=transition=${clip.transition!.type}:duration=${n(td)}:offset=${n(acc - td)}[${nv}]`,
      );
      filters.push(`[${a}][a${k}]acrossfade=d=${n(td)}[${na}]`);
      acc += clipLength(clip) - td;
    }
    v = nv;
    a = na;
  }

  // textos
  const texts = [...project.texts].sort((x, y) => x.start - y.start);
  if (texts.length) {
    const font = findFont();
    const tmpDir = path.join(dir, '.tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const chain = texts.map((t, i) => {
      const tf = path.join(tmpDir, `text-${i}.txt`);
      fs.writeFileSync(tf, t.text);
      tempFiles.push(tf);
      return drawtext(t, tf, font, H);
    });
    filters.push(`[${v}]${chain.join(',')}[vout]`);
    v = 'vout';
  }

  args.push('-filter_complex', filters.join(';\n'));
  args.push('-map', `[${v}]`, '-map', `[${a}]`);
  args.push(
    '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats',
    outFile,
  );
  return { args, duration: totalDuration(project), tempFiles };
}

function drawtext(t: TextOverlay, textFile: string, font: string | null, H: number): string {
  const y =
    t.position === 'top' ? `${Math.round(H * 0.12)}` : t.position === 'center' ? '(h-text_h)/2' : `${Math.round(H * 0.8)}-text_h`;
  const parts = [
    `textfile=${filterPath(textFile)}`,
    font ? `fontfile=${filterPath(font)}` : '',
    `fontsize=${Math.round(t.size)}`,
    `fontcolor=${t.color || '#ffffff'}`,
    `line_spacing=${Math.round(t.size * 0.2)}`,
    `x=(w-text_w)/2`,
    `y=${y}`,
    t.background ? `box=1:boxcolor=${t.background}:boxborderw=${Math.round(t.size * 0.35)}` : `borderw=${Math.max(2, Math.round(t.size / 18))}:bordercolor=black@0.85`,
    `enable='between(t,${n(t.start)},${n(t.end)})'`,
  ];
  return 'drawtext=' + parts.filter(Boolean).join(':');
}

export interface RenderJob {
  state: 'idle' | 'running' | 'done' | 'error';
  progress: number;
  output?: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export function renderProject(
  project: Project,
  dir: string,
  outFile: string,
  onProgress?: (p: number) => void,
): Promise<void> {
  const plan = buildRender(project, dir, outFile);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', plan.args, { cwd: dir });
    let stderr = '';
    p.stderr.on('data', (d) => {
      stderr += d;
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });
    p.stdout.on('data', (d: Buffer) => {
      const m = String(d).match(/out_time_us=(\d+)/g);
      if (m && onProgress) {
        const us = Number(m[m.length - 1].split('=')[1]);
        onProgress(Math.min(0.99, us / 1e6 / Math.max(0.1, plan.duration)));
      }
    });
    p.on('error', reject);
    p.on('close', (code) => {
      plan.tempFiles.forEach((f) => fs.rmSync(f, { force: true }));
      if (code === 0) {
        onProgress?.(1);
        resolve();
      } else reject(new Error(stderr.split('\n').filter(Boolean).slice(-8).join('\n')));
    });
  });
}
