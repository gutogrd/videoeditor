import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Clip, Project, TextOverlay, VideoLayer } from '../shared/types';
import { hasLayers, renderLayers } from './layers';
import { layout, totalDuration } from '../shared/timeline';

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

const n6 = (x: number) => x.toFixed(6);

/**
 * Marcação de cor idêntica em TODO intermediário: se os pedaços tivessem marcações diferentes (bt709, sem marcação, só colorspace, bt601...),
 * a passada final veria os quadros mudarem de propriedades no meio da lista concat e o FFmpeg reiniciaria o filtergraph.
 * Os valores de YUV seguem como no render de filtergraph único (que não convertia a matriz); só a faixa (pc → tv) é convertida pelo
 * `format=yuv420p` que vem antes, e o resultado é marcado como bt709 tv.
 */
const TAG_FILTER = 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';
const TAG_OUT = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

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

// ---------------------------------------------------------------------------------------------------------------------
// Montagem da base em etapas (memória baixa e quase constante, qualquer que seja o número de trechos):
//  1. cada pedaço de trecho é normalizado num intermediário (.mov H.264 quase sem perda + PCM), UM FFmpeg por vez;
//  2. cada transição vira um intermediário próprio (xfade + acrossfade entre a ponta do trecho anterior e o começo do seguinte,
//     2 entradas); o que não tem transição segue como está e é concatenado depois pelo demuxer concat, sem recodificar;
//  3. a passada final lê a lista concat (1 entrada) e põe textos, camadas de vídeo e camadas do navegador, gerando o MP4.
// O recorte (from/to) é feito já na etapa 1: só se gera o que toca a janela.
// ---------------------------------------------------------------------------------------------------------------------

/** posição de cada trecho em QUADROS (a partir de layout(), a mesma regra de duração/transição da prévia) */
export function frameLayout(project: Project) {
  const fps = project.format.fps;
  const placed = layout(project);
  const S = placed.map((p) => Math.round(p.start * fps));
  const E = placed.map((p) => Math.round(p.end * fps));
  const N = placed.map((_, k) => Math.max(1, E[k] - S[k]));
  // quadros de sobreposição com o trecho anterior (0 = corte seco)
  const D = placed.map((p, k) => (k === 0 || p.transitionIn <= 0 ? 0 : Math.max(0, Math.min(E[k - 1] - S[k], N[k - 1], N[k]))));
  return { placed, S, E, N, D, total: E.length ? E[E.length - 1] : 0 };
}

/** o enquadramento de um trecho (scale/crop/pad e zoom fixo ou progressivo); `first` = quadro do pedaço dentro do trecho */
function clipFit(clip: Clip, W: number, H: number, fps: number, frames: number, first: number): string {
  const z = Math.max(1, clip.zoom ?? 1);
  const zTo = clip.zoomTo !== undefined ? Math.max(1, clip.zoomTo) : undefined;
  const progressive = zTo !== undefined && Math.abs(zTo - z) > 0.001;
  const base = (zz: number) =>
    (clip.fit ?? 'cover') === 'cover'
      ? `scale=${Math.round(W * zz)}:${Math.round(H * zz)}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${W}:${H}`
      : `scale=${Math.round(W * zz)}:${Math.round(H * zz)}:force_original_aspect_ratio=decrease:force_divisible_by=2,crop='min(iw,${W})':'min(ih,${H})',pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`;
  // zoom progressivo: enquadra em 1x, dobra a resolução (movimento suave, sem tremer) e usa zoompan quadro a quadro
  return progressive
    ? `${base(1)},scale=${W * 2}:${H * 2}:flags=bicubic,zoompan=z='${z}+(${n(zTo! - z)})*min((on+${first})/${Math.max(1, frames - 1)},1)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${W}x${H}:fps=${fps}`
    : base(z);
}

/** FFmpeg que normaliza `count` quadros de um trecho (a partir do quadro `first` dele) num intermediário */
export function normalizeArgs(project: Project, dir: string, clip: Clip, first: number, count: number, clipFrames: number, outFile: string): string[] {
  const { width: W, height: H, fps } = project.format;
  const src = project.sources.find((s) => s.id === clip.sourceId);
  if (!src) throw new Error(`trecho ${clip.id}: fonte ${clip.sourceId} não existe`);
  const dur = count / fps;
  const ts = Math.round(fps * 1000);
  const filters = [
    `[0:v]setpts=PTS-STARTPTS,fps=${fps},${clipFit(clip, W, H, fps, clipFrames, first)},setsar=1,format=yuv420p,${TAG_FILTER},` +
      `tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${count},setpts=N/(${fps}*TB)[v]`,
    src.hasAudio
      ? `[0:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${clip.volume ?? 1},apad,atrim=duration=${n6(dur)},asetpts=PTS-STARTPTS[a]`
      : `anullsrc=r=48000:cl=stereo,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${n6(dur)},asetpts=PTS-STARTPTS[a]`,
  ];
  return [
    '-y', '-hide_banner',
    '-ss', n6(clip.in + first / fps), '-t', n6(dur + 0.2), '-i', path.join(dir, src.file),
    '-filter_complex', filters.join(';\n'),
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', ...TAG_OUT, '-r', String(fps), '-video_track_timescale', String(ts),
    '-c:a', 'pcm_s16le', '-ar', '48000', '-f', 'mov',
    '-progress', 'pipe:1', '-nostats',
    outFile,
  ];
}

/** transição entre a ponta do trecho anterior (`tail`) e o começo do seguinte (`head`), ambos com `d` quadros; guarda os quadros lo..hi */
function transitionArgs(type: string, fps: number, tail: string, head: string, d: number, lo: number, hi: number, outFile: string): string[] {
  const dur = n6(d / fps);
  const ts = Math.round(fps * 1000);
  const filters = [
    `[0:v][1:v]xfade=transition=${type}:duration=${dur}:offset=0,trim=start_frame=${lo}:end_frame=${hi},setpts=N/(${fps}*TB),${TAG_FILTER}[v]`,
    `[0:a][1:a]acrossfade=d=${dur},atrim=start=${n6(lo / fps)}:end=${n6(hi / fps)},asetpts=PTS-STARTPTS[a]`,
  ];
  return [
    '-y', '-hide_banner', '-i', tail, '-i', head,
    '-filter_complex', filters.join(';\n'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', ...TAG_OUT, '-r', String(fps), '-video_track_timescale', String(ts),
    '-c:a', 'pcm_s16le', '-ar', '48000', '-f', 'mov', '-progress', 'pipe:1', '-nostats', outFile,
  ];
}

/** junção de emergência (trecho mais curto que as duas transições dele): acumula de dois em dois, xfade ou concat */
function chainJoinArgs(type: string | null, fps: number, acc: string, next: string, accFrames: number, d: number, outFile: string): string[] {
  const ts = Math.round(fps * 1000);
  const dur = n6(d / fps);
  const filters =
    type && d > 0
      ? [
          `[0:v][1:v]xfade=transition=${type}:duration=${dur}:offset=${n6((accFrames - d) / fps)},setpts=N/(${fps}*TB),${TAG_FILTER}[v]`,
          `[0:a][1:a]acrossfade=d=${dur},asetpts=PTS-STARTPTS[a]`,
        ]
      : [`[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v0][a]`, `[v0]setpts=N/(${fps}*TB),${TAG_FILTER}[v]`];
  return [
    '-y', '-hide_banner', '-i', acc, '-i', next,
    '-filter_complex', filters.join(';\n'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', ...TAG_OUT, '-r', String(fps), '-video_track_timescale', String(ts),
    '-c:a', 'pcm_s16le', '-ar', '48000', '-f', 'mov', '-progress', 'pipe:1', '-nostats', outFile,
  ];
}

export interface BaseResult {
  /** argumentos de entrada do FFmpeg final (a base: vídeo + voz, começando em `from`) */
  inputArgs: string[];
  /** quadros da base */
  frames: number;
}

interface BaseJob {
  name: string;
  args: string[];
  /** quadros que o passo produz (para o progresso) */
  frames: number;
  phase: 'pieces' | 'joins';
}

/**
 * Etapas 1 e 2: gera os intermediários da janela [F0, F1) (em quadros da timeline) dentro de `seqDir` e devolve a entrada do FFmpeg final.
 * Cada FFmpeg abre no máximo 2 entradas e roda sozinho; o pico de memória não depende do número de trechos.
 */
export async function buildBase(
  project: Project,
  dir: string,
  seqDir: string,
  F0: number,
  F1: number,
  onProgress: (phase: 'pieces' | 'joins', p: number) => void,
  signal?: AbortSignal,
): Promise<BaseResult> {
  const { fps } = project.format;
  const { placed, S, E, N, D } = frameLayout(project);
  fs.mkdirSync(seqDir, { recursive: true });
  let seq = 0;
  const file = (tag: string) => path.join(seqDir, `${String(seq++).padStart(3, '0')}-${tag}.mov`);
  const jobs: BaseJob[] = [];
  const doneFrames = { pieces: 0, joins: 0 };
  const totalFrames = { pieces: 0, joins: 0 };
  const add = (job: BaseJob) => {
    jobs.push(job);
    totalFrames[job.phase] += job.frames;
  };
  const run = async () => {
    for (const job of jobs) {
      await runFfmpeg(job.args, dir, (sec) => onProgress(job.phase, (doneFrames[job.phase] + Math.min(job.frames, sec * fps)) / Math.max(1, totalFrames[job.phase])), signal);
      doneFrames[job.phase] += job.frames;
      onProgress(job.phase, doneFrames[job.phase] / Math.max(1, totalFrames[job.phase]));
    }
  };

  const overlapOk = placed.every((_, k) => D[k] + (D[k + 1] ?? 0) <= N[k]);
  if (!overlapOk) return chainBase();

  // ---- caminho normal: corpos (sem transição) + um intermediário por transição, tudo concatenado depois ----
  const list: string[] = []; // arquivos na ordem da timeline
  for (let k = 0; k < placed.length; k++) {
    const head = D[k];
    const tail = D[k + 1] ?? 0;
    // transição de entrada: [S[k], S[k]+head)
    if (head > 0) {
      const a = Math.max(S[k], F0);
      const b = Math.min(S[k] + head, F1);
      if (b > a) {
        const tailFile = file(`t${k}-tail`);
        const headFile = file(`t${k}-head`);
        add({ name: 'tail', phase: 'pieces', frames: head, args: normalizeArgs(project, dir, placed[k - 1].clip, N[k - 1] - head, head, N[k - 1], tailFile) });
        add({ name: 'head', phase: 'pieces', frames: head, args: normalizeArgs(project, dir, placed[k].clip, 0, head, N[k], headFile) });
        const out = file(`x${k}`);
        add({ name: 'xfade', phase: 'joins', frames: b - a, args: transitionArgs(placed[k].clip.transition!.type, fps, tailFile, headFile, head, a - S[k], b - S[k], out) });
        list.push(out);
      }
    }
    // corpo: [S[k]+head, E[k]-tail)
    const a = Math.max(S[k] + head, F0);
    const b = Math.min(E[k] - tail, F1);
    if (b > a) {
      const out = file(`c${k}`);
      add({ name: 'body', phase: 'pieces', frames: b - a, args: normalizeArgs(project, dir, placed[k].clip, a - S[k], b - a, N[k], out) });
      list.push(out);
    }
  }
  if (!list.length) throw new Error('a janela do render está vazia');
  await run();
  const listFile = path.join(seqDir, 'base.ffconcat');
  fs.writeFileSync(listFile, 'ffconcat version 1.0\n' + list.map((f) => `file '${f.replace(/'/g, "'\\''")}'\n`).join(''));
  return { inputArgs: ['-f', 'concat', '-safe', '0', '-i', listFile], frames: F1 - F0 };

  // ---- caminho de emergência: acumula trecho a trecho (só quando um trecho é mais curto que as suas duas transições) ----
  async function chainBase(): Promise<BaseResult> {
    let k0 = placed.findIndex((_, k) => E[k] > F0);
    if (k0 < 0) k0 = placed.length - 1;
    if (k0 > 0 && D[k0] > 0 && F0 < S[k0] + D[k0]) k0--;
    let k1 = placed.length - 1;
    for (let k = 0; k < placed.length; k++) if (S[k] < F1) k1 = k;
    const files = new Map<number, string>();
    for (let k = k0; k <= k1; k++) {
      const out = file(`n${k}`);
      files.set(k, out);
      add({ name: 'clip', phase: 'pieces', frames: N[k], args: normalizeArgs(project, dir, placed[k].clip, 0, N[k], N[k], out) });
    }
    // as junções dependem dos arquivos acima: gera tudo em ordem, apagando o acumulado anterior
    await run();
    jobs.length = 0;
    let acc = files.get(k0)!;
    let accFrames = N[k0];
    for (let k = k0 + 1; k <= k1; k++) {
      const out = file(`acc${k}`);
      const type = D[k] > 0 ? placed[k].clip.transition!.type : null;
      totalFrames.joins += N[k];
      await runFfmpeg(chainJoinArgs(type, fps, acc, files.get(k)!, accFrames, D[k], out), dir, (sec) => onProgress('joins', (doneFrames.joins + Math.min(N[k], sec * fps)) / Math.max(1, totalFrames.joins)), signal);
      doneFrames.joins += N[k];
      fs.rmSync(acc, { force: true });
      fs.rmSync(files.get(k)!, { force: true });
      acc = out;
      accFrames += N[k] - D[k];
    }
    return { inputArgs: ['-ss', n6((F0 - S[k0]) / fps), '-t', n6((F1 - F0) / fps), '-i', acc], frames: F1 - F0 };
  }
}

/**
 * Etapa 3, a passada final: lê a base (já cortada em `from`) e aplica textos, camadas de vídeo (FFmpeg) e as camadas do navegador;
 * o tempo de tudo é relativo ao início da base. A mixagem de faixas de áudio continua sendo o passo seguinte (buildAudioPass).
 */
export function buildFinalPass(
  project: Project,
  dir: string,
  base: BaseResult,
  outFile: string,
  range: { from: number; to: number; total: number },
  opts: RenderOptions = {},
): { args: string[]; duration: number; tempFiles: string[] } {
  const { width: W, height: H, fps } = project.format;
  const { from, to, total } = range;
  const args: string[] = ['-y', '-hide_banner', '-reinit_filter', '0', ...base.inputArgs];
  const filters: string[] = [];
  const tempFiles: string[] = [];
  const duration = base.frames / fps;
  let v = 'vbase';
  filters.push(`[0:v]setpts=N/(${fps}*TB)[vbase]`);
  if (opts.format !== 'png') filters.push(`[0:a]aresample=48000,asetpts=N/SR/TB[a]`);

  // textos (tempo relativo à janela)
  const texts = project.texts.filter((t) => t.end > from && t.start < to).sort((x, y) => x.start - y.start);
  if (texts.length) {
    const font = findFont();
    const tmpDir = path.join(dir, '.tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const chain = texts.map((t, i) => {
      const tf = path.join(tmpDir, `text-${Date.now()}-${i}.txt`);
      fs.writeFileSync(tf, t.text);
      tempFiles.push(tf);
      return drawtext({ ...t, start: t.start - from, end: t.end - from }, tf, font, H);
    });
    filters.push(`[${v}]${chain.join(',')}[vout]`);
    v = 'vout';
  }

  // camadas de vídeo (overlay, com ou sem alfa): o FFmpeg sobrepõe por faixa, ENTRE o vídeo base (com os textos) e as camadas
  // desenhadas pelo navegador (texto animado, imagens, componentes), que ficam sempre por cima. Posição/escala/opacidade/rotação
  // fixas e entrada/saída como fade; keyframes e as outras animações só existem na prévia.
  let nInputs = 1;
  const vlayers = (project.layers ?? [])
    .filter((l): l is VideoLayer => l.kind === 'video' && !l.hidden && l.end > l.start && l.start < to && Math.min(l.end, total) > from)
    .sort((x, y) => x.track - y.track || x.start - y.start);
  vlayers.forEach((l, j) => {
    const src = project.sources.find((x) => x.id === l.sourceId);
    if (!src) throw new Error(`camada de vídeo ${l.id}: fonte ${l.sourceId} não existe`);
    const idx = nInputs++;
    const end = Math.min(l.end, total, to);
    const cut = Math.max(0, from - l.start);
    const startRel = Math.max(0, l.start - from);
    const len = end - Math.max(l.start, from);
    const fullLen = Math.min(l.end, total) - l.start;
    const alphaVp9 = src.hasAlpha && /\.webm$/i.test(src.file);
    if (alphaVp9) args.push('-c:v', 'libvpx-vp9'); // o decoder nativo do VP9 ignora o alfa
    if (l.loop) args.push('-stream_loop', '-1');
    args.push('-ss', n(Math.max(0, l.in + cut)), '-t', n(len + 0.2), '-i', path.join(dir, src.file));
    const tr = { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0, ...l.transform };
    const w = Math.max(2, Math.round((l.width ?? W) * Math.max(0.01, tr.scale) / 2) * 2);
    const chain = [`setpts=PTS-STARTPTS`, `fps=${fps}`, 'format=rgba', `scale=${w}:-2`];
    if (Math.abs(tr.rotation) > 0.01) chain.push(`rotate=${n((tr.rotation * Math.PI) / 180)}:c=none:ow=rotw(${n((tr.rotation * Math.PI) / 180)}):oh=roth(${n((tr.rotation * Math.PI) / 180)})`);
    if (tr.opacity < 0.999) chain.push(`colorchannelmixer=aa=${n(Math.max(0, tr.opacity))}`);
    const fin = l.enter && l.enter.anim !== 'none' ? Math.min(l.enter.duration, fullLen) - cut : 0;
    const fout = l.exit && l.exit.anim !== 'none' ? Math.min(l.exit.duration, fullLen) : 0;
    if (fin > 0) chain.push(`fade=t=in:st=0:d=${n(fin)}:alpha=1`);
    if (fout > 0) chain.push(`fade=t=out:st=${n(Math.max(0, fullLen - fout - cut))}:d=${n(fout)}:alpha=1`);
    chain.push(`trim=duration=${n(len)}`, `setpts=PTS-STARTPTS+${n(startRel)}/TB`);
    filters.push(`[${idx}:v]${chain.join(',')}[vl${j}]`);
    const nv = `vlay${j}`;
    filters.push(
      `[${v}][vl${j}]overlay=x='(main_w-overlay_w)/2+${n(tr.x)}':y='(main_h-overlay_h)/2+${n(tr.y)}':enable='between(t,${n(startRel)},${n(startRel + len)})':eof_action=pass:format=auto[${nv}]`,
    );
    v = nv;
  });
  // camadas do navegador: o vídeo delas já começa em `from`, como a base
  if (opts.overlayFile) {
    const ov = nInputs++;
    args.push('-i', opts.overlayFile);
    filters.push(`[${ov}:v]setpts=PTS-STARTPTS[ovl]`);
    filters.push(`[${v}][ovl]overlay=0:0:format=auto:eof_action=pass[vlay]`);
    v = 'vlay';
  }

  args.push('-filter_complex', filters.join(';\n'), '-map', `[${v}]`);
  if (opts.format === 'png') {
    args.push('-an', '-frames:v', '1', '-update', '1', '-progress', 'pipe:1', '-nostats', outFile);
    return { args, duration: Math.max(0.1, duration), tempFiles };
  }
  args.push(
    '-map', '[a]',
    '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(opts.crf ?? 20), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-t', n6(duration),
    '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats',
    outFile,
  );
  return { args, duration, tempFiles };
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
  const { fps } = project.format;
  const total = totalDuration(project);
  const { total: totalFrames } = frameLayout(project);
  if (!totalFrames) throw new Error('a timeline está vazia');
  // janela em quadros: o render inteiro, ou só [from, to) (png: um quadro)
  const F0 = Math.max(0, Math.min(Math.round((opts.from ?? 0) * fps), totalFrames - 1));
  const F1 = fmt === 'png' ? F0 + 1 : Math.max(F0 + 1, Math.min(Math.round((opts.to ?? total) * fps), totalFrames));
  const from = F0 / fps;
  const to = F1 / fps;
  const tmpDir = path.join(dir, '.tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const seqDir = path.join(tmpDir, `seq-${stamp}`);
  const cleanup: string[] = [seqDir];
  // fases (pesos): camadas do navegador → trechos 50 → junções 15 → passada final 30 → GIF → mixagem de áudio 5
  const extra = fmt === 'mp4' ? extraAudio(project, total) : { any: false };
  const phases = [hasLayers(project) ? 13 : 0, 50, 15, 30, fmt === 'gif' ? 8 : 0, extra.any ? 5 : 0];
  const sum = phases.reduce((x, y) => x + y, 0);
  let done = 0;
  const step = (i: number) => (p: number) => onProgress?.(Math.min(0.99, (done + phases[i] * Math.min(1, Math.max(0, p))) / sum));
  let ok = false;
  try {
    let overlayFile: string | undefined;
    if (phases[0]) {
      overlayFile = path.join(tmpDir, `layers-${stamp}.mov`);
      cleanup.push(overlayFile);
      await renderLayers(project, dir, overlayFile, { from, to, onProgress: step(0), signal: opts.signal });
      done += phases[0];
    }
    const base = await buildBase(project, dir, seqDir, F0, F1, (phase, p) => step(phase === 'pieces' ? 1 : 2)(p), opts.signal);
    done += phases[1] + phases[2];
    // com faixas de áudio a passada final sai num temporário (vídeo + voz); o passo de áudio gera o arquivo final
    const videoOut = fmt === 'gif' ? path.join(tmpDir, `gif-src-${stamp}.mp4`) : extra.any ? path.join(tmpDir, `pass1-${stamp}.mp4`) : outFile;
    if (videoOut !== outFile) cleanup.push(videoOut);
    const plan = buildFinalPass(project, dir, base, videoOut, { from, to, total }, { ...opts, format: fmt === 'png' ? 'png' : 'mp4', overlayFile });
    cleanup.push(...plan.tempFiles);
    await runFfmpeg(plan.args, dir, (sec) => step(3)(sec / Math.max(0.1, plan.duration)), opts.signal);
    done += phases[3];
    if (fmt !== 'png') await checkOutput(videoOut, base.frames, fps);
    // a base não é mais necessária
    fs.rmSync(seqDir, { recursive: true, force: true });
    if (fmt === 'gif') {
      const w = Math.min(540, project.format.width);
      await runFfmpeg(
        ['-y', '-hide_banner', '-i', videoOut, '-filter_complex', `fps=15,scale=${w}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a`, '-progress', 'pipe:1', '-nostats', outFile],
        dir,
        (sec) => step(4)(sec / Math.max(0.1, to - from)),
        opts.signal,
      );
    }
    if (extra.any) {
      const pass2 = buildAudioPass(project, dir, videoOut, outFile, { from, to, total });
      await runFfmpeg(pass2.args, dir, (sec) => step(5)(sec / Math.max(0.1, pass2.duration)), opts.signal);
    }
    onProgress?.(1);
    ok = true;
  } finally {
    cleanup.forEach((f) => fs.rmSync(f, { recursive: true, force: true }));
    // cancelado ou com erro: não deixa arquivo final pela metade
    if (!ok) fs.rmSync(outFile, { force: true });
  }
}

/** confere o vídeo gerado: se faltar mais de 1 quadro o render falha (em vez de entregar um vídeo cortado); áudio mais longo que o vídeo só avisa */
async function checkOutput(file: string, expected: number, fps: number): Promise<void> {
  const probe = (args: string[]) =>
    new Promise<string>((resolve, reject) => {
      const p = spawn('ffprobe', ['-v', 'error', ...args, '-of', 'csv=p=0', file]);
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.on('error', reject);
      p.on('close', () => resolve(out.trim()));
    });
  const got = Number((await probe(['-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets'])).split(',')[0]);
  if (Number.isFinite(got) && got < expected - 1) throw new Error(`render incompleto: ${got} de ${expected} quadros`);
  const vd = Number(await probe(['-select_streams', 'v:0', '-show_entries', 'stream=duration']));
  const ad = Number(await probe(['-select_streams', 'a:0', '-show_entries', 'stream=duration']));
  if (Number.isFinite(vd) && Number.isFinite(ad) && ad > vd + 1 / fps) console.warn(`aviso: o áudio (${ad.toFixed(2)} s) é mais longo que o vídeo (${vd.toFixed(2)} s)`);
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
