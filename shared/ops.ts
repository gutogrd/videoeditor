// Operações de edição: funções puras que recebem um projeto e devolvem outro.
import { clipLength, layout, locate, round, type PlacedClip } from './timeline';
import { uid, type Clip, type Project } from './types';

export function clipAt(p: Project, t: number): { placed: PlacedClip; sourceTime: number } | null {
  return locate(layout(p), t);
}

/** Corta o trecho sob o cursor em dois. */
export function splitAt(p: Project, t: number): { project: Project; newClipId?: string } {
  const at = clipAt(p, t);
  if (!at) return { project: p };
  const { clip } = at.placed;
  const st = round(at.sourceTime);
  if (st - clip.in < 0.05 || clip.out - st < 0.05) return { project: p };
  const a: Clip = { ...clip, out: st };
  const b: Clip = { ...clip, id: uid('c'), in: st, transition: undefined };
  const clips = [...p.clips];
  clips.splice(at.placed.index, 1, a, b);
  return { project: { ...p, clips }, newClipId: b.id };
}

/** Apara o início do trecho sob o cursor até o cursor. */
export function trimStartAt(p: Project, t: number): Project {
  const at = clipAt(p, t);
  if (!at) return p;
  const { clip, index } = at.placed;
  if (clip.out - at.sourceTime < 0.05) return p;
  return updateClip(p, clip.id, { in: round(at.sourceTime) }, index);
}

/** Apara o fim do trecho sob o cursor até o cursor. */
export function trimEndAt(p: Project, t: number): Project {
  const at = clipAt(p, t);
  if (!at) return p;
  const { clip, index } = at.placed;
  if (at.sourceTime - clip.in < 0.05) return p;
  return updateClip(p, clip.id, { out: round(at.sourceTime) }, index);
}

export function updateClip(p: Project, id: string, patch: Partial<Clip>, _index?: number): Project {
  return { ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
}

export function removeClip(p: Project, id: string): Project {
  return { ...p, clips: p.clips.filter((c) => c.id !== id), notes: p.notes.map((n) => (n.clipId === id ? { ...n, clipId: undefined } : n)) };
}

export function moveClip(p: Project, id: string, dir: -1 | 1): Project {
  const i = p.clips.findIndex((c) => c.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= p.clips.length) return p;
  const clips = [...p.clips];
  [clips[i], clips[j]] = [clips[j], clips[i]];
  return { ...p, clips };
}

export function duplicateClip(p: Project, id: string): Project {
  const i = p.clips.findIndex((c) => c.id === id);
  if (i < 0) return p;
  const clips = [...p.clips];
  clips.splice(i + 1, 0, { ...p.clips[i], id: uid('c'), transition: undefined });
  return { ...p, clips };
}

export function appendSource(p: Project, sourceId: string): Project {
  const s = p.sources.find((x) => x.id === sourceId);
  if (!s) return p;
  return { ...p, clips: [...p.clips, { id: uid('c'), sourceId, in: 0, out: round(s.duration), name: s.label }] };
}

/** Início do trecho na timeline. */
export function clipStart(p: Project, id: string): number {
  return layout(p).find((x) => x.clip.id === id)?.start ?? 0;
}

/**
 * Remove os silêncios de um trecho: troca o trecho pelos pedaços com fala.
 * `silences` vem em tempo da fonte. `pad` mantém um respiro antes/depois da fala.
 */
export function removeSilences(
  p: Project,
  clipId: string,
  silences: { start: number; end: number }[],
  pad = 0.08,
): { project: Project; removed: number; pieces: number } {
  const i = p.clips.findIndex((c) => c.id === clipId);
  if (i < 0) return { project: p, removed: 0, pieces: 0 };
  const clip = p.clips[i];
  const keep: [number, number][] = [];
  let cursor = clip.in;
  for (const s of [...silences].sort((a, b) => a.start - b.start)) {
    const ss = Math.max(clip.in, s.start + pad);
    const se = Math.min(clip.out, s.end - pad);
    if (se - ss < 0.1) continue;
    if (ss > cursor) keep.push([cursor, ss]);
    cursor = Math.max(cursor, se);
  }
  if (cursor < clip.out) keep.push([cursor, clip.out]);
  const pieces = keep.filter(([a, b]) => b - a >= 0.15);
  if (!pieces.length) return { project: p, removed: 0, pieces: 0 };
  const newClips: Clip[] = pieces.map(([a, b], k) => ({
    ...clip,
    id: k === 0 ? clip.id : uid('c'),
    in: round(a),
    out: round(b),
    transition: k === 0 ? clip.transition : undefined,
  }));
  const clips = [...p.clips];
  clips.splice(i, 1, ...newClips);
  const removed = clipLength(clip) - newClips.reduce((s, c) => s + clipLength(c), 0);
  return { project: { ...p, clips }, removed, pieces: newClips.length };
}
