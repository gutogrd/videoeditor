import type { Clip, Project } from './types';

export interface PlacedClip {
  clip: Clip;
  index: number;
  /** início na timeline */
  start: number;
  /** fim na timeline */
  end: number;
  /** duração efetiva da transição de entrada (0 para corte seco) */
  transitionIn: number;
}

export function clipLength(c: Clip): number {
  return Math.max(0, c.out - c.in);
}

/** Duração de transição efetivamente aplicável entre `prev` e `cur`. */
export function effectiveTransition(prev: Clip | undefined, cur: Clip): number {
  if (!prev || !cur.transition || cur.transition.type === 'cut') return 0;
  const max = Math.min(clipLength(prev), clipLength(cur)) - 0.05;
  return Math.max(0, Math.min(cur.transition.duration, max));
}

/** Posiciona os trechos na timeline, considerando a sobreposição das transições. */
export function layout(project: Project): PlacedClip[] {
  const out: PlacedClip[] = [];
  let cursor = 0;
  project.clips.forEach((clip, index) => {
    const td = effectiveTransition(project.clips[index - 1], clip);
    const start = cursor - td;
    const end = start + clipLength(clip);
    out.push({ clip, index, start, end, transitionIn: td });
    cursor = end;
  });
  return out;
}

export function totalDuration(project: Project): number {
  const l = layout(project);
  return l.length ? l[l.length - 1].end : 0;
}

/**
 * Qual trecho aparece no tempo `t` da timeline. Durante uma transição, troca
 * para o trecho seguinte na metade da sobreposição.
 */
export function locate(placed: PlacedClip[], t: number): { placed: PlacedClip; sourceTime: number } | null {
  if (!placed.length) return null;
  let found = placed[placed.length - 1];
  for (let i = 0; i < placed.length; i++) {
    const p = placed[i];
    const next = placed[i + 1];
    const switchAt = next ? next.start + next.transitionIn / 2 : Infinity;
    if (t < switchAt) {
      found = p;
      break;
    }
  }
  const sourceTime = found.clip.in + Math.min(Math.max(0, t - found.start), clipLength(found.clip));
  return { placed: found, sourceTime };
}

export function fmtTime(t: number, withFrames = false): string {
  if (!isFinite(t)) t = 0;
  const sign = t < 0 ? '-' : '';
  t = Math.abs(t);
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  if (withFrames) return `${sign}${m}:${s.toFixed(2).padStart(5, '0')}`;
  return `${sign}${m}:${Math.floor(s).toString().padStart(2, '0')}`;
}

export function round(t: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(t * f) / f;
}
