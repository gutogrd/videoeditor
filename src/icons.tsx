// Ícones do IA Moviemate, na gramática dos ícones da GC (design-sys/gc-hub/assets/Icons):
// traço principal na cor do texto, detalhe secundário apagado e um acento de ação em teal.
// Desenhados em 24×24, traço 1.75, pontas arredondadas.
import type { TransitionType } from '../shared/types';

type P = { size?: number; className?: string; title?: string };

const S = ({ size = 16, className, title, children }: P & { children: React.ReactNode }) => (
  <svg
    className={`ico ${className ?? ''}`}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.75}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden={title ? undefined : true}
    role={title ? 'img' : undefined}
  >
    {title && <title>{title}</title>}
    {children}
  </svg>
);

// classes: .sec = traço secundário (apagado), .acc = acento teal (traço), .accf = acento teal (preenchido)
export const Icon = {
  first: (p: P) => <S {...p}><path d="M6 5v14" /><path className="accf" d="M18 6v12l-8.5-6L18 6Z" /></S>,
  last: (p: P) => <S {...p}><path d="M18 5v14" /><path className="accf" d="M6 6v12l8.5-6L6 6Z" /></S>,
  stepBack: (p: P) => <S {...p}><path d="M7 5v14" /><path className="acc" d="m18 6-8 6 8 6V6Z" /></S>,
  stepFwd: (p: P) => <S {...p}><path d="M17 5v14" /><path className="acc" d="m6 6 8 6-8 6V6Z" /></S>,
  volume: (p: P) => <S {...p}><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4v-5Z" /><path className="acc" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></S>,
  mute: (p: P) => <S {...p}><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4v-5Z" /><path className="acc" d="m16 9.5 5 5m0-5-5 5" /></S>,
  play: (p: P) => <S {...p}><path className="accf" d="M8 5.5v13l10.5-6.5L8 5.5Z" /></S>,
  pause: (p: P) => <S {...p}><path className="acc" d="M9 6v12M15 6v12" strokeWidth={2.5} /></S>,
  cut: (p: P) => (
    <S {...p}>
      <circle cx="6.5" cy="17.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" />
      <path d="M8.3 15.7 18 4M15.7 15.7 6 4" />
      <path className="acc" d="M12 2.5v2.5M12 20v1.5" />
    </S>
  ),
  trimStart: (p: P) => (
    <S {...p}>
      <rect className="sec" x="9" y="6" width="12" height="12" rx="2" />
      <path className="acc" d="M5 4v16" />
      <path d="m13 9-3 3 3 3" />
    </S>
  ),
  trimEnd: (p: P) => (
    <S {...p}>
      <rect className="sec" x="3" y="6" width="12" height="12" rx="2" />
      <path className="acc" d="M19 4v16" />
      <path d="m11 9 3 3-3 3" />
    </S>
  ),
  trash: (p: P) => (
    <S {...p}>
      <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" />
      <path className="sec" d="M10 11v5M14 11v5" />
    </S>
  ),
  rename: (p: P) => (
    <S {...p}>
      <path d="M3.5 12.5V5a1.5 1.5 0 0 1 1.5-1.5h7.5l8 8-9 9-8-8Z" />
      <circle className="accf" cx="8" cy="8" r="1.6" stroke="none" />
    </S>
  ),
  silence: (p: P) => (
    <S {...p}>
      <path d="M3 12h2M7 8v8M10 10v4" />
      <path className="sec" d="M14 12h2" strokeDasharray="0.1 3" />
      <path d="M19 9v6M21 12h0" />
      <path className="acc" d="M12.5 4v16" />
    </S>
  ),
  text: (p: P) => (
    <S {...p}>
      <path d="M5 6.5V4.5h14v2M12 4.5v15M9 19.5h6" />
      <path className="acc" d="M17 14.5h4" />
    </S>
  ),
  note: (p: P) => (
    <S {...p}>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4V16h0A1.5 1.5 0 0 1 4 14.5v-9Z" />
      <path className="acc" d="M8 8.5h8M8 12h5" />
    </S>
  ),
  undo: (p: P) => (
    <S {...p}>
      <path d="M9 14 4 9l5-5" />
      <path className="acc" d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </S>
  ),
  redo: (p: P) => (
    <S {...p}>
      <path d="m15 14 5-5-5-5" />
      <path className="acc" d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </S>
  ),
  zoom: (p: P) => (
    <S {...p}>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path className="acc" d="m15.5 15.5 5 5" />
    </S>
  ),
  plus: (p: P) => <S {...p}><path className="acc" d="M12 5v14M5 12h14" /></S>,
  back: (p: P) => <S {...p}><path d="M15 5 8 12l7 7" /></S>,
  claude: (p: P) => (
    <S {...p}>
      <path className="acc" d="M12 3.5c.6 4.4 1.9 6.9 8.5 8.5-6.6 1.6-7.9 4.1-8.5 8.5-.6-4.4-1.9-6.9-8.5-8.5 6.6-1.6 7.9-4.1 8.5-8.5Z" />
    </S>
  ),
  user: (p: P) => (
    <S {...p}>
      <circle cx="12" cy="8.5" r="3.5" />
      <path className="sec" d="M5 20a7 7 0 0 1 14 0" />
    </S>
  ),
  export: (p: P) => (
    <S {...p}>
      <path d="M12 15V3.5M7.5 8 12 3.5 16.5 8" />
      <path className="acc" d="M4.5 14v4.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V14" />
    </S>
  ),
  image: (p: P) => (
    <S {...p}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path className="sec" d="m4 17 5-5 4 4 2.5-2.5L20 18" />
      <circle className="accf" cx="15.5" cy="9" r="1.6" stroke="none" />
    </S>
  ),
  video: (p: P) => (
    <S {...p}>
      <rect x="3.5" y="5.5" width="12" height="13" rx="2" />
      <path className="acc" d="m15.5 10.5 5-3v9l-5-3" />
    </S>
  ),
  music: (p: P) => (
    <S {...p}>
      <path d="M9 18V6.5l10-2V16" />
      <circle className="accf" cx="6.5" cy="18" r="2.5" stroke="none" />
      <circle className="accf" cx="16.5" cy="16" r="2.5" stroke="none" />
    </S>
  ),
  sfx: (p: P) => (
    <S {...p}>
      <path d="M4 10v4h3l4.5 3.5v-11L7 10H4Z" />
      <path className="acc" d="M15 9.5a3.5 3.5 0 0 1 0 5M17.5 7a7 7 0 0 1 0 10" />
    </S>
  ),
  layers: (p: P) => (
    <S {...p}>
      <path d="m12 4 8.5 4.5L12 13 3.5 8.5 12 4Z" />
      <path className="sec" d="m3.5 12.5 8.5 4.5 8.5-4.5" />
      <path className="acc" d="m3.5 16 8.5 4.5 8.5-4.5" />
    </S>
  ),
  keyframe: (p: P) => <S {...p}><path className="acc" d="M12 4.5 19.5 12 12 19.5 4.5 12 12 4.5Z" /></S>,
  eye: (p: P) => <S {...p}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle className="acc" cx="12" cy="12" r="3" /></S>,
  queue: (p: P) => <S {...p}><path d="M4 6h11M4 12h11M4 18h7" /><path className="acc" d="m17 15 4 3-4 3v-6Z" /></S>,
  check: (p: P) => <S {...p}><path className="acc" d="m5 12.5 4.5 4.5L19 7.5" /></S>,
};

// Transições: dois quadros (o que sai, apagado; o que entra, em traço cheio) e o gesto da transição em teal.
export function TransitionIcon({ type, size = 16, className }: { type: TransitionType; size?: number; className?: string }) {
  const p = { size, className };
  switch (type) {
    case 'cut':
      return <S {...p}><rect className="sec" x="2.5" y="6" width="8" height="12" rx="1.5" /><rect x="13.5" y="6" width="8" height="12" rx="1.5" /><path className="acc" d="M12 3v18" /></S>;
    case 'fade': // dissolver: dois quadros sobrepostos, a interseção em teal
      return <S {...p}><rect className="sec" x="3" y="5" width="11" height="11" rx="2" /><rect x="10" y="8" width="11" height="11" rx="2" /><rect className="accf" x="10" y="8" width="4" height="8" rx="0.5" stroke="none" opacity=".8" /></S>;
    case 'fadeblack': // passa pelo preto: quadro → disco cheio → quadro
      return <S {...p}><rect className="sec" x="2" y="7" width="6" height="10" rx="1.5" /><circle className="accf" cx="12" cy="12" r="3" stroke="none" /><rect x="16" y="7" width="6" height="10" rx="1.5" /></S>;
    case 'fadewhite': // flash: raios curtos em volta
      return <S {...p}><circle cx="12" cy="12" r="3.5" /><path className="acc" d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></S>;
    case 'slideleft':
      return <S {...p}><rect x="4" y="5" width="16" height="14" rx="2" /><path className="sec" d="M14 5v14" /><path className="acc" d="M11 12H6.5m2.5-2.5L6.5 12 9 14.5" /></S>;
    case 'slideright':
      return <S {...p}><rect x="4" y="5" width="16" height="14" rx="2" /><path className="sec" d="M10 5v14" /><path className="acc" d="M13 12h4.5M15 9.5l2.5 2.5-2.5 2.5" /></S>;
    case 'slideup':
      return <S {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path className="sec" d="M4 14h16" /><path className="acc" d="M12 11.5V7m-2.5 2.5L12 7l2.5 2.5" /></S>;
    case 'wipeleft': // cortina: metade preenchida e a borda que varre
      return <S {...p}><rect x="4" y="5" width="16" height="14" rx="2" /><path className="accf" d="M6 5h6v14H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" stroke="none" opacity=".35" /><path className="acc" d="M12 3.5v17" /></S>;
    case 'circleopen': // arcos concêntricos, o motivo do símbolo da GC
      return <S {...p}><rect className="sec" x="3" y="3" width="18" height="18" rx="2.5" /><circle cx="12" cy="12" r="5.5" /><circle className="accf" cx="12" cy="12" r="2" stroke="none" /></S>;
    case 'zoomin':
      return <S {...p}><rect className="sec" x="3" y="3" width="18" height="18" rx="2.5" /><rect x="8" y="8" width="8" height="8" rx="1.5" /><path className="acc" d="M3.5 3.5 7 7M20.5 3.5 17 7M3.5 20.5 7 17M20.5 20.5 17 17" /></S>;
  }
}
