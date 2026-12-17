// Resumo legível de um projeto: o que o Claude lê antes de editar (CLI e API usam o mesmo texto).
import fs from 'node:fs';
import path from 'node:path';
import type { Project } from '../shared/types';
import { projectDir, run } from './store';
import { renderProject } from './render';
import { fmtTime, layout, locate, totalDuration } from '../shared/timeline';

const t = (x: number) => fmtTime(x, true);

export function summaryText(p: Project, slug: string): string {
  const out: string[] = [];
  const L = layout(p);
  out.push(`# ${p.name}  (${slug})`);
  out.push(`Formato: ${p.format.width}x${p.format.height} @${p.format.fps}fps · Duração: ${t(totalDuration(p))}`);
  if (p.brief) out.push(`\nBriefing:\n${p.brief}`);
  out.push(`\nFontes:`);
  for (const s of p.sources) out.push(`  ${s.id}  ${s.label}  (${s.file}, ${s.duration.toFixed(2)}s, ${s.kind === 'audio' ? 'áudio' : `${s.width}x${s.height}${s.kind === 'image' ? ', imagem' : s.hasAudio ? '' : ', sem áudio'}${s.hasAlpha ? ', com alfa' : ''}`})`);
  out.push(`\nTimeline:`);
  for (const pc of L) {
    const c = pc.clip;
    const src = p.sources.find((s) => s.id === c.sourceId);
    const tr = c.transition && c.transition.type !== 'cut' ? ` ← ${c.transition.type} ${pc.transitionIn.toFixed(2)}s` : '';
    const extra = [c.fit === 'contain' ? 'contain' : '', c.zoomTo !== undefined ? `zoom ${Math.round((c.zoom ?? 1) * 100)}%→${Math.round(c.zoomTo * 100)}%` : c.zoom && c.zoom !== 1 ? `zoom ${c.zoom}` : '', c.volume !== undefined && c.volume !== 1 ? `vol ${c.volume}` : '']
      .filter(Boolean)
      .join(', ');
    out.push(
      `  ${String(pc.index + 1).padStart(2)}. [${t(pc.start)} → ${t(pc.end)}] ${c.id} "${c.name ?? ''}"  ${src?.label ?? c.sourceId} ${c.in.toFixed(2)}–${c.out.toFixed(2)}${tr}${extra ? ` (${extra})` : ''}`,
    );
  }
  if (p.texts.length) {
    out.push(`\nTextos:`);
    for (const x of p.texts) out.push(`  ${x.id} [${t(x.start)} → ${t(x.end)}] ${x.position} ${x.size}px: ${JSON.stringify(x.text)}`);
  }
  if (p.layers?.length) {
    out.push(`\nCamadas (faixa maior fica por cima):`);
    for (const l of [...p.layers].sort((a, b) => b.track - a.track || a.start - b.start)) {
      const what = l.kind === 'component' ? `${l.component} ${JSON.stringify(l.props)}` : l.kind === 'text' ? `texto ${JSON.stringify(l.text)}` : l.kind === 'video' ? `vídeo ${l.sourceId} ${l.in.toFixed(2)}s${l.width ? ` largura ${l.width}px` : ''}${l.mute === false ? ` com áudio vol ${l.volume ?? 1}` : ' mudo'}${l.loop ? ' em loop' : ''}` : `imagem ${l.sourceId}`;
      const anim = [l.enter ? `entra ${l.enter.anim} ${l.enter.duration}s` : '', l.exit ? `sai ${l.exit.anim} ${l.exit.duration}s` : '', l.keyframes?.length ? `${l.keyframes.length} keyframes` : '', l.hidden ? 'oculta' : '']
        .filter(Boolean)
        .join(', ');
      out.push(`  ${l.id} faixa ${l.track} [${t(l.start)} → ${t(l.end)}] "${l.name ?? ''}" ${what}${anim ? ` (${anim})` : ''}`);
    }
  }
  if (p.audio?.length) {
    out.push(`\nÁudio (música e efeitos):`);
    for (const x of [...p.audio].sort((a, b) => a.start - b.start)) {
      const src = p.sources.find((s) => s.id === x.sourceId);
      const end = x.start + (x.out - x.in);
      const fx = [x.fadeIn ? `fade in ${x.fadeIn}s` : '', x.fadeOut ? `fade out ${x.fadeOut}s` : '', x.duck ? 'duck (abaixa na fala)' : ''].filter(Boolean).join(', ');
      out.push(`  ${x.id} ${x.kind === 'music' ? 'música' : 'sfx'} pista ${(x.track ?? 0) + 1} [${t(x.start)} → ${t(end)}] "${x.name ?? src?.label ?? x.sourceId}" fonte ${x.sourceId} ${x.in.toFixed(2)}–${x.out.toFixed(2)} vol ${x.volume}${fx ? ` (${fx})` : ''}`);
    }
  }
  const open = p.notes.filter((x) => x.status === 'open');
  out.push(`\nObservações (${open.length} abertas de ${p.notes.length}):`);
  for (const x of [...p.notes].sort((a, b) => a.time - b.time)) {
    const at = locate(L, x.time);
    const where = at ? ` (trecho ${at.placed.index + 1} "${at.placed.clip.name ?? ''}", fonte ${at.sourceTime.toFixed(2)}s)` : '';
    out.push(`  ${x.status === 'open' ? '[ ]' : '[x]'} ${x.id} @${t(x.time)}${x.end !== undefined ? `–${t(x.end)}` : ''}${where} ${x.author}: ${x.text}${x.reply ? `\n      ↳ ${x.reply}` : ''}`);
  }
  return out.join('\n');
}

/**
 * PNG de um ponto da timeline, para o Claude "ver" a edição.
 * Rápido: só o quadro da fonte. `camadas`: o quadro final (cortes, zoom, textos e camadas).
 */
export async function frameFile(p: Project, slug: string, time: number, opts: { camadas?: boolean; width?: number } = {}): Promise<string> {
  const dir = projectDir(slug);
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  if (opts.camadas) {
    const out = path.join(dir, 'frames', `t${time.toFixed(2)}-final.png`);
    await renderProject(p, dir, out, () => {}, { format: 'png', from: time });
    return out;
  }
  const at = locate(layout(p), time);
  if (!at) throw new Error('timeline vazia');
  const src = p.sources.find((s) => s.id === at.placed.clip.sourceId)!;
  const out = path.join(dir, 'frames', `t${time.toFixed(2)}.png`);
  const r = await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(at.sourceTime), '-i', path.join(dir, src.file), '-frames:v', '1', '-vf', `scale=${opts.width ?? 480}:-2`, out]);
  if (r.code !== 0) throw new Error(r.stderr);
  return out;
}

/**
 * Miniatura do projeto (JPEG ~360 px de largura), em cache em <projeto>/.thumb.jpg.
 * Primeiro trecho da timeline (in + 0,5 s, limitado ao fim do trecho); sem trechos, a primeira fonte.
 * Devolve null quando não há mídia.
 */
export async function thumbFile(p: Project, slug: string): Promise<string | null> {
  const dir = projectDir(slug);
  const out = path.join(dir, '.thumb.jpg');
  const pj = path.join(dir, 'project.json');
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(pj).mtimeMs) return out;
  const clip = p.clips[0];
  const clipSrc = clip && p.sources.find((s) => s.id === clip.sourceId);
  const src = clipSrc ?? p.sources.find((s) => s.kind !== 'image') ?? p.sources[0];
  if (!src) return null;
  const abs = path.resolve(dir, src.file);
  if (!abs.startsWith(dir + path.sep) || !fs.existsSync(abs)) return null;
  const args = ['-y', '-v', 'error'];
  if (src.kind !== 'image') {
    const t = clip && clipSrc ? Math.min(clip.in + 0.5, Math.max(clip.in, clip.out - 0.05)) : Math.min(0.5, Math.max(0, src.duration - 0.05));
    args.push('-ss', String(Math.max(0, t)));
  }
  const tmp = out + '.tmp.jpg';
  args.push('-i', abs, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', tmp);
  const r = await run('ffmpeg', args);
  if (r.code !== 0 || !fs.existsSync(tmp)) {
    fs.rmSync(tmp, { force: true });
    return null;
  }
  fs.renameSync(tmp, out);
  return out;
}
