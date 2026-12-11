// Motor de animação no estilo do Remotion: tudo é função do tempo, nada depende do relógio.
// O mesmo cálculo serve para a prévia e para o render quadro a quadro, então os dois batem.
import type { Ease, Keyframe, Layer, LayerAnim, LayerTransform } from '../../shared/types';

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** curva de Bézier cúbica (como Easing.bezier do Remotion / cubic-bezier do CSS) */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x;
      const d = dx(t);
      if (Math.abs(e) < 1e-6 || Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    return sy(clamp(t));
  };
}

/** mola amortecida (como spring() do Remotion): 0 → 1 com leve passagem do ponto */
export function spring(t: number, { damping = 12, stiffness = 120, mass = 1 } = {}) {
  if (t <= 0) return 0;
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
}

export const Easing = {
  linear: (x: number) => x,
  in: bezier(0.42, 0, 1, 1),
  out: bezier(0, 0, 0.58, 1),
  inOut: bezier(0.65, 0, 0.35, 1),
  /** ease-entrada do GC Motion */
  gc: bezier(0.16, 1, 0.3, 1),
  /** ease-saida do GC Motion */
  gcOut: bezier(0.7, 0, 0.84, 0),
  spring: (x: number) => spring(x * 1.1, { damping: 11, stiffness: 140 }),
};

export const ease = (e: Ease | undefined) => Easing[e ?? 'gc'];

/** interpolate() do Remotion: mapeia t de [a,b] para [c,d], com curva e trava nas pontas */
export function interpolate(t: number, [a, b]: [number, number], [c, d]: [number, number], fn: (x: number) => number = Easing.linear) {
  const p = b === a ? 1 : clamp((t - a) / (b - a));
  return c + (d - c) * fn(p);
}

/* ---------- camadas ---------- */

export const DEFAULT_T: LayerTransform = { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0 };

/** valores de x/y/scale/opacity/rotation no tempo local t (segundos desde o início da camada) */
export function transformAt(layer: Layer, t: number): LayerTransform {
  const base = { ...DEFAULT_T, ...layer.transform };
  const kfs = (layer.keyframes ?? []).slice().sort((a, b) => a.t - b.t);
  if (!kfs.length) return base;
  const full = (k: Keyframe): LayerTransform => ({ ...base, ...stripT(k) });
  if (t <= kfs[0].t) return full(kfs[0]);
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i], b = kfs[i + 1];
    if (t <= b.t) {
      const p = ease(a.ease)(clamp((t - a.t) / Math.max(1e-6, b.t - a.t)));
      const A = full(a), B = full(b);
      return {
        x: A.x + (B.x - A.x) * p,
        y: A.y + (B.y - A.y) * p,
        scale: A.scale + (B.scale - A.scale) * p,
        opacity: A.opacity + (B.opacity - A.opacity) * p,
        rotation: A.rotation + (B.rotation - A.rotation) * p,
      };
    }
  }
  return full(kfs[kfs.length - 1]);
}
const stripT = (k: Keyframe) => {
  const { t: _t, ease: _e, ...rest } = k;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Partial<LayerTransform>;
};

/** efeito de uma animação de entrada (p: 0 = início, 1 = pronto). Na saída, p vai de 1 a 0. */
export function animStyle(anim: LayerAnim, p: number, raw: number): { dx: number; dy: number; s: number; o: number; blur: number } {
  const q = 1 - p;
  switch (anim) {
    case 'none': return { dx: 0, dy: 0, s: 1, o: raw > 0 ? 1 : 0, blur: 0 };
    case 'fade': return { dx: 0, dy: 0, s: 1, o: p, blur: 0 };
    case 'rise': return { dx: 0, dy: 56 * q, s: 1, o: clamp(p * 1.4), blur: 0 };
    case 'drop': return { dx: 0, dy: -56 * q, s: 1, o: clamp(p * 1.4), blur: 0 };
    case 'left': return { dx: -120 * q, dy: 0, s: 1, o: clamp(p * 1.4), blur: 0 };
    case 'right': return { dx: 120 * q, dy: 0, s: 1, o: clamp(p * 1.4), blur: 0 };
    case 'pop': return { dx: 0, dy: 0, s: 0.86 + 0.14 * p, o: clamp(p * 1.4), blur: 0 };
    case 'spring': return { dx: 0, dy: 0, s: 0.4 + 0.6 * p, o: clamp(raw * 3), blur: 0 };
    case 'blur': return { dx: 0, dy: 0, s: 1, o: p, blur: 24 * q };
  }
}

/** estilo CSS completo da camada no tempo global `time` (null = fora do ar) */
export function layerStyle(layer: Layer, time: number): React.CSSProperties | null {
  if (layer.hidden || time < layer.start || time >= layer.end) return null;
  const t = time - layer.start;
  const len = layer.end - layer.start;
  const tr = transformAt(layer, t);
  let dx = 0, dy = 0, s = 1, o = 1, blur = 0;
  const en = layer.enter;
  if (en && en.anim !== 'none' && en.duration > 0) {
    const raw = clamp(t / en.duration);
    const p = en.anim === 'spring' ? spring(t, { damping: 11, stiffness: 140 }) : Easing.gc(raw);
    const a = animStyle(en.anim, p, raw);
    dx += a.dx; dy += a.dy; s *= a.s; o *= a.o; blur += a.blur;
  }
  const ex = layer.exit;
  if (ex && ex.anim !== 'none' && ex.duration > 0) {
    const left = len - t;
    if (left < ex.duration) {
      const raw = clamp(left / ex.duration);
      const p = 1 - Easing.gcOut(1 - raw);
      const a = animStyle(ex.anim === 'spring' ? 'pop' : ex.anim, p, raw);
      dx += a.dx; dy -= a.dy; s *= a.s; o *= a.o; blur += a.blur;
    }
  }
  return {
    transform: `translate(${tr.x + dx}px, ${tr.y + dy}px) scale(${tr.scale * s}) rotate(${tr.rotation}deg)`,
    opacity: clamp(tr.opacity * o),
    filter: blur > 0.1 ? `blur(${blur.toFixed(1)}px)` : undefined,
  };
}

/** entrada de um elemento interno de componente (stagger por índice), no padrão do GC Motion: sobe 56px em 0,4 s */
export function rise(t: number, i: number, stagger = 0.1, dur = 0.4): React.CSSProperties {
  const p = Easing.gc(clamp((t - i * stagger) / dur));
  return { opacity: clamp(p * 1.4), transform: `translateY(${56 * (1 - p)}px)` };
}
export function pop(t: number, i: number, stagger = 0.1, dur = 0.4): React.CSSProperties {
  const p = Easing.gc(clamp((t - i * stagger) / dur));
  return { opacity: clamp(p * 1.4), transform: `scale(${0.86 + 0.14 * p})` };
}
export function slide(t: number, i: number, stagger = 0.1, dur = 0.4): React.CSSProperties {
  const p = Easing.gc(clamp((t - i * stagger) / dur));
  return { opacity: clamp(p * 1.4), transform: `translateX(${-80 * (1 - p)}px)` };
}
/** progresso 0→1 de um "destaque" (caixa que varre, barra que cresce) que começa em `at` segundos */
export function grow(t: number, at: number, dur = 0.6) {
  return Easing.gc(clamp((t - at) / dur));
}
