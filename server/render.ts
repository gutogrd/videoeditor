import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Project, TextOverlay, VideoLayer } from '../shared/types';
import { hasLayers, renderLayers } from './layers';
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

/** opções de saída, como na fila de render do Remotion */
export interface RenderOptions {
  /** mp4 (padrão), gif ou png (um quadro, no tempo `from`) */
  format?: 'mp4' | 'gif' | 'png';
  /** qualidade do H.264: 15 = alta, 20 = padrão, 28 = leve */
  crf?: number;
  /** trecho da timeline, em segundos (padrão: o vídeo inteiro) */
  from?: number;
  to?: number;
  /** vídeo com as camadas (gerado por renderLayers), que começa em `from` */
  overlayFile?: string;
  /** cancelar: mata o processo em andamento e limpa os temporários */
  signal?: AbortSignal;
}

export function buildRender(project: Project, dir: string, outFile: string, opts: RenderOptions = {}): RenderPlan {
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

  // camadas (texto animado, imagens, componentes do GC Motion), por cima de tudo
  const total = totalDuration(project);
  const from = Math.max(0, Math.min(opts.from ?? 0, total));
  const to = Math.max(from + 1 / fps, Math.min(opts.to ?? total, total));
  let nInputs = project.clips.length;

  // camadas de vídeo (overlay, com ou sem alfa): o FFmpeg sobrepõe por faixa, ENTRE o vídeo base (com os textos) e as camadas
  // desenhadas pelo navegador (texto animado, imagens, componentes), que ficam sempre por cima. Posição/escala/opacidade/rotação
  // fixas e entrada/saída como fade; keyframes e as outras animações só existem na prévia.
  const vlayers = (project.layers ?? [])
    .filter((l): l is VideoLayer => l.kind === 'video' && !l.hidden && l.end > l.start && l.start < total)
    .sort((x, y) => x.track - y.track || x.start - y.start);
  vlayers.forEach((l, j) => {
    const src = project.sources.find((x) => x.id === l.sourceId);
    if (!src) throw new Error(`camada de vídeo ${l.id}: fonte ${l.sourceId} não existe`);
    const idx = nInputs++;
    const len = Math.min(l.end, total) - l.start;
    const alphaVp9 = src.hasAlpha && /\.webm$/i.test(src.file);
    if (alphaVp9) args.push('-c:v', 'libvpx-vp9'); // o decoder nativo do VP9 ignora o alfa
    if (l.loop) args.push('-stream_loop', '-1');
    args.push('-ss', n(Math.max(0, l.in)), '-t', n(len + 0.2), '-i', path.join(dir, src.file));
    const tr = { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0, ...l.transform };
    const w = Math.max(2, Math.round((l.width ?? W) * Math.max(0.01, tr.scale) / 2) * 2);
    const chain = [`setpts=PTS-STARTPTS`, `fps=${fps}`, 'format=rgba', `scale=${w}:-2`];
    if (Math.abs(tr.rotation) > 0.01) chain.push(`rotate=${n((tr.rotation * Math.PI) / 180)}:c=none:ow=rotw(${n((tr.rotation * Math.PI) / 180)}):oh=roth(${n((tr.rotation * Math.PI) / 180)})`);
    if (tr.opacity < 0.999) chain.push(`colorchannelmixer=aa=${n(Math.max(0, tr.opacity))}`);
    const fin = l.enter && l.enter.anim !== 'none' ? Math.min(l.enter.duration, len) : 0;
    const fout = l.exit && l.exit.anim !== 'none' ? Math.min(l.exit.duration, len) : 0;
    if (fin > 0) chain.push(`fade=t=in:st=0:d=${n(fin)}:alpha=1`);
    if (fout > 0) chain.push(`fade=t=out:st=${n(len - fout)}:d=${n(fout)}:alpha=1`);
    chain.push(`trim=duration=${n(len)}`, `setpts=PTS-STARTPTS+${n(l.start)}/TB`);
    filters.push(`[${idx}:v]${chain.join(',')}[vl${j}]`);
    const nv = `vlay${j}`;
    filters.push(
      `[${v}][vl${j}]overlay=x='(main_w-overlay_w)/2+${n(tr.x)}':y='(main_h-overlay_h)/2+${n(tr.y)}':enable='between(t,${n(l.start)},${n(l.start + len)})':eof_action=pass:format=auto[${nv}]`,
    );
    v = nv;
  });
  if (opts.overlayFile) {
    const ov = nInputs++;
    args.push('-i', opts.overlayFile);
    filters.push(`[${ov}:v]setpts=PTS-STARTPTS+${n(from)}/TB[ovl]`);
    filters.push(`[${v}][ovl]overlay=0:0:format=auto:eof_action=pass[vlay]`);
    v = 'vlay';
  }

  // um quadro só: o áudio montado não tem saída, então vai para um sumidouro
  if (opts.format === 'png') filters.push(`[${a}]anullsink`);
  args.push('-filter_complex', filters.join(';\n'));
  args.push('-map', `[${v}]`);
  const ranged = from > 0 || to < total - 1e-3;
  if (opts.format === 'png') {
    args.push('-ss', n(from), '-frames:v', '1', '-update', '1', '-progress', 'pipe:1', '-nostats', outFile);
    return { args, duration: Math.max(0.1, from), tempFiles };
  }
  args.push('-map', `[${a}]`);
  if (ranged) args.push('-ss', n(from), '-to', n(to));
  args.push(
    '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(opts.crf ?? 20), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats',
    outFile,
  );
  return { args, duration: ranged ? to : total, tempFiles };
}

/** faixas de áudio válidas e camadas de vídeo com som: o que o segundo passo (só áudio) mixa por cima da voz */
export function extraAudio(project: Project, total: number) {
  const tracks = (project.audio ?? []).filter((t) => project.sources.some((s) => s.id === t.sourceId) && t.out - t.in > 0.02 && t.start < total);
  const vlayers = (project.layers ?? []).filter(
    (l): l is VideoLayer => l.kind === 'video' && !l.hidden && l.mute === false && l.end > l.start && l.start < total && !!project.sources.find((x) => x.id === l.sourceId)?.hasAudio,
  );
  return { tracks, vlayers, any: tracks.length + vlayers.length > 0 };
}

/**
 * Segundo passo do render, só de áudio (evita o FFmpeg guardar quadros de vídeo na fila do filtergraph, que estourava a memória):
 * entra o MP4 do passo 1 (vídeo + voz) e as faixas; sai o mesmo vídeo (copy) com a mixagem final.
 * `from`/`to` = o recorte da timeline que o passo 1 já fez (o áudio do passo 1 começa em `from`).
 */
export function buildAudioPass(project: Project, dir: string, pass1: string, outFile: string, range: { from: number; to: number; total: number }): { args: string[]; duration: number } {
  const n3 = n;
  const { from, to, total } = range;
  const rangeLen = to - from;
  const { tracks, vlayers } = extraAudio(project, total);
  const args: string[] = ['-y', '-hide_banner', '-i', pass1];
  const filters: string[] = [];
  const keyN = tracks.filter((t) => t.duck).length;
  if (keyN) filters.push(`[0:a]asplit=${1 + keyN}[avoice]${Array.from({ length: keyN }, (_, i) => `[akey${i}]`).join('')}`);
  const mix: string[] = [keyN ? '[avoice]' : '[0:a]'];
  let nIn = 1;
  let ki = 0;
  tracks.forEach((t, i) => {
    const src = project.sources.find((x) => x.id === t.sourceId)!;
    // áudio que passa do fim do vídeo é cortado; o recorte (from/to) desloca e apara a faixa
    const effEnd = Math.min(t.start + (t.out - t.in), total);
    const cut = Math.max(0, from - t.start);
    const startRel = Math.max(0, t.start - from);
    const len = Math.min(effEnd - t.start - cut, rangeLen - startRel);
    if (len <= 0.02) return;
    const idx = nIn++;
    args.push('-i', path.join(dir, src.file));
    const fi = Math.max(0, t.fadeIn ?? 0) - cut;
    const fo = Math.min(Math.max(0, t.fadeOut ?? 0), effEnd - t.start);
    const ms = Math.round(startRel * 1000);
    const chain = [
      `atrim=start=${n3(t.in + cut)}:end=${n3(t.in + cut + len)}`,
      'asetpts=PTS-STARTPTS',
      'aresample=48000',
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      `volume=${Math.min(2, Math.max(0, t.volume ?? 1))}`,
    ];
    if (fi > 0.001) chain.push(`afade=t=in:st=0:d=${n3(fi)}`);
    const foSt = effEnd - t.start - fo - cut;
    if (fo > 0 && foSt + fo > 0.001) chain.push(`afade=t=out:st=${n3(Math.max(0, foSt))}:d=${n3(foSt < 0 ? fo + foSt : fo)}`);
    if (ms > 0) chain.push(`adelay=${ms}|${ms}`);
    const label = `at${i}`;
    if (t.duck) {
      filters.push(`[${idx}:a]${chain.join(',')}[${label}r]`);
      filters.push(`[${label}r][akey${ki++}]sidechaincompress=threshold=0.06:ratio=4:attack=30:release=500[${label}]`);
    } else filters.push(`[${idx}:a]${chain.join(',')}[${label}]`);
    mix.push(`[${label}]`);
  });
  // áudio das camadas de vídeo (mute: false), como uma faixa a partir do início da camada
  vlayers.forEach((l, i) => {
    const src = project.sources.find((x) => x.id === l.sourceId)!;
    const end = Math.min(l.end, total);
    const cut = Math.max(0, from - l.start);
    const startRel = Math.max(0, l.start - from);
    const len = Math.min(end - l.start - cut, rangeLen - startRel);
    if (len <= 0.02) return;
    const idx = nIn++;
    if (l.loop) args.push('-stream_loop', '-1');
    args.push('-ss', n3(Math.max(0, l.in + cut)), '-t', n3(len + 0.2), '-i', path.join(dir, src.file));
    const ms = Math.round(startRel * 1000);
    const label = `av${i}`;
    filters.push(
      `[${idx}:a]atrim=duration=${n3(len)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${Math.min(2, Math.max(0, l.volume ?? 1))}${ms > 0 ? `,adelay=${ms}|${ms}` : ''}[${label}]`,
    );
    mix.push(`[${label}]`);
  });
  filters.push(`${mix.join('')}amix=inputs=${mix.length}:normalize=0:duration=first,alimiter=limit=0.95,loudnorm=I=-14:TP=-1.5,aresample=48000[amix]`);
  args.push('-filter_complex', filters.join(';\n'), '-map', '0:v', '-map', '[amix]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-t', n3(rangeLen), '-progress', 'pipe:1', '-nostats', outFile);
  return { args, duration: rangeLen };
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

export async function renderProject(
  project: Project,
  dir: string,
  outFile: string,
  onProgress?: (p: number) => void,
  opts: RenderOptions = {},
): Promise<void> {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const fmt = opts.format ?? (outFile.endsWith('.gif') ? 'gif' : outFile.endsWith('.png') ? 'png' : 'mp4');
  const total = totalDuration(project);
  const from = Math.max(0, Math.min(opts.from ?? 0, total));
  // png: alguns quadros de folga, porque o -ss de saída pode cair no quadro seguinte ao das camadas
  const to = fmt === 'png' ? Math.min(total, from + 0.2) : Math.min(opts.to ?? total, total);
  const tmpDir = path.join(dir, '.tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const cleanup: string[] = [];
  // fases: camadas (se houver) → corte/FFmpeg → GIF (se pedido) → mixagem de áudio (2º passo, só quando há faixas)
  const extra = fmt === 'mp4' ? extraAudio(project, total) : { any: false };
  const phases = [hasLayers(project) ? 0.45 : 0, 1, fmt === 'gif' ? 0.25 : 0, extra.any ? 0.11 : 0];
  const sum = phases.reduce((x, y) => x + y, 0);
  let done = 0;
  const step = (i: number) => (p: number) => onProgress?.(Math.min(0.99, (done + phases[i] * Math.min(1, p)) / sum));
  let ok = false;
  try {
    let overlayFile: string | undefined;
    if (phases[0]) {
      overlayFile = path.join(tmpDir, `layers-${Date.now()}.mov`);
      cleanup.push(overlayFile);
      await renderLayers(project, dir, overlayFile, { from, to, onProgress: step(0), signal: opts.signal });
      done += phases[0];
    }
    // com faixas de áudio o passo 1 sai num temporário (vídeo + voz, como sempre); o passo 2 gera o arquivo final
    const videoOut = fmt === 'gif' ? path.join(tmpDir, `gif-src-${Date.now()}.mp4`) : extra.any ? path.join(tmpDir, `pass1-${Date.now()}.mp4`) : outFile;
    if (videoOut !== outFile) cleanup.push(videoOut);
    const plan = buildRender(project, dir, videoOut, { ...opts, format: fmt === 'png' ? 'png' : 'mp4', from, to: fmt === 'png' ? undefined : to, overlayFile });
    cleanup.push(...plan.tempFiles);
    await runFfmpeg(plan.args, dir, (sec) => step(1)(sec / Math.max(0.1, plan.duration)), opts.signal);
    done += phases[1];
    if (fmt === 'gif') {
      const w = Math.min(540, project.format.width);
      await runFfmpeg(
        ['-y', '-hide_banner', '-i', videoOut, '-filter_complex', `fps=15,scale=${w}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a`, '-progress', 'pipe:1', '-nostats', outFile],
        dir,
        (sec) => step(2)(sec / Math.max(0.1, to - from)),
        opts.signal,
      );
    }
    if (extra.any) {
      const pass2 = buildAudioPass(project, dir, videoOut, outFile, { from, to, total });
      await runFfmpeg(pass2.args, dir, (sec) => step(3)(sec / Math.max(0.1, pass2.duration)), opts.signal);
    }
    onProgress?.(1);
    ok = true;
  } finally {
    cleanup.forEach((f) => fs.rmSync(f, { force: true }));
    // cancelado ou com erro: não deixa arquivo final pela metade
    if (!ok) fs.rmSync(outFile, { force: true });
  }
}

function runFfmpeg(args: string[], cwd: string, onSec?: (s: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('cancelado'));
    const p = spawn('ffmpeg', args, { cwd });
    const onAbort = () => p.kill('SIGKILL');
    signal?.addEventListener('abort', onAbort, { once: true });
    let stderr = '';
    p.stderr.on('data', (d) => {
      stderr += d;
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });
    p.stdout.on('data', (d: Buffer) => {
      const m = String(d).match(/out_time_us=(\d+)/g);
      if (m && onSec) onSec(Number(m[m.length - 1].split('=')[1]) / 1e6);
    });
    p.on('error', reject);
    p.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(new Error('cancelado'));
      return code === 0 ? resolve() : reject(new Error(stderr.split('\n').filter(Boolean).slice(-8).join('\n')));
    });
  });
}
