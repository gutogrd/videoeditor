import { useRef } from 'react';
import { Icon } from './icons';
import { fmtTime } from '../shared/timeline';

interface Props {
  time: number;
  total: number;
  fps: number;
  playing: boolean;
  volume: number;
  muted: boolean;
  stageW: number;
  onToggle: () => void;
  onSeek: (t: number) => void;
  onVolume: (v: number) => void;
  onMute: () => void;
}

/** Controles de reprodução embaixo da prévia. Usa as mesmas ações dos atalhos (Espaço, ←/→, Home/End). */
export function PlayerBar({ time, total, fps, playing, volume, muted, stageW, onToggle, onSeek, onVolume, onMute }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const clamp = (t: number) => Math.min(total, Math.max(0, t));
  const step = (d: number) => onSeek(clamp(Math.round(time * fps + d) / fps));
  const at = (x: number) => {
    const r = bar.current!.getBoundingClientRect();
    onSeek(clamp(((x - r.left) / Math.max(1, r.width)) * total));
  };
  // botões não ficam com o foco: Espaço e as setas continuam valendo para o editor
  const noFocus = { tabIndex: -1, onMouseDown: (e: React.MouseEvent) => e.preventDefault() };
  const pct = total > 0 ? Math.min(100, (time / total) * 100) : 0;
  const vol = muted ? 0 : volume;
  return (
    <div className="playerbar" role="group" aria-label="Controles de reprodução" style={{ width: Math.max(440, stageW + 24) }}>
      <div
        className="pb-scrub"
        ref={bar}
        role="slider"
        aria-label="Posição"
        aria-valuemin={0}
        aria-valuemax={Math.round(total * 100) / 100}
        aria-valuenow={Math.round(time * 100) / 100}
        onPointerDown={(e) => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); at(e.clientX); }}
        onPointerMove={(e) => { if (drag.current) at(e.clientX); }}
        onPointerUp={() => { drag.current = false; }}
        onPointerCancel={() => { drag.current = false; }}
      >
        <i className="pb-fill" style={{ width: `${pct}%` }} />
        <i className="pb-knob" style={{ left: `${pct}%` }} />
      </div>
      <div className="pb-row">
        <span className="pb-time clock">{fmtTime(time, true)} <em>/ {fmtTime(total, true)}</em></span>
        <div className="pb-btns">
          <button {...noFocus} onClick={() => onSeek(0)} title="Início (Home)" aria-label="Ir ao início"><Icon.first size={18} /></button>
          <button {...noFocus} onClick={() => step(-1)} title="Quadro anterior (←)" aria-label="Quadro anterior"><Icon.stepBack size={18} /></button>
          <button {...noFocus} className="pb-play" onClick={onToggle} title="Reproduzir / pausar (Espaço)" aria-label={playing ? 'Pausar' : 'Reproduzir'}>
            {playing ? <Icon.pause size={22} /> : <Icon.play size={22} />}
          </button>
          <button {...noFocus} onClick={() => step(1)} title="Próximo quadro (→)" aria-label="Próximo quadro"><Icon.stepFwd size={18} /></button>
          <button {...noFocus} onClick={() => onSeek(total)} title="Fim (End)" aria-label="Ir ao fim"><Icon.last size={18} /></button>
        </div>
        <div className="pb-vol">
          <button {...noFocus} onClick={onMute} title={muted ? 'Ligar o som da prévia' : 'Silenciar a prévia'} aria-label={muted ? 'Ligar o som' : 'Silenciar'}>
            {vol === 0 ? <Icon.mute size={18} /> : <Icon.volume size={18} />}
          </button>
          <input
            type="range" min={0} max={1} step={0.05} value={vol} aria-label="Volume da prévia" title="Volume da prévia (não muda o projeto)"
            onChange={(e) => onVolume(Number(e.target.value))}
            onPointerUp={(e) => e.currentTarget.blur()}
            onKeyDown={(e) => { if (e.key === ' ') e.currentTarget.blur(); }}
          />
        </div>
      </div>
    </div>
  );
}
