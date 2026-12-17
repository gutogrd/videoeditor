// Botão "＋ Camada": texto animado, imagem ou um dos componentes do GC Motion.
import { useEffect, useRef, useState } from 'react';
import type { Project } from '../shared/types';
import { COMPONENTS } from './motion/components';
import { Icon } from './icons';

type Spec = { kind: 'text' } | { kind: 'image'; sourceId: string } | { kind: 'video'; sourceId: string } | { kind: 'component'; component: string };

export function AddLayerButton({ project, onAdd }: { project: Project; onAdd: (s: Spec) => void }) {
  const [open, setOpen] = useState<{ left: number; bottom: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      setOpen(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close); };
  }, [open]);
  const images = project.sources.filter((s) => s.kind === 'image');
  const videos = project.sources.filter((s) => s.kind !== 'image' && s.kind !== 'audio');
  const pick = (s: Spec) => { onAdd(s); setOpen(null); };
  const groups = ['Falas', 'Dados', 'Processo', 'Marca'] as const;
  return (
    <div ref={ref} style={{ display: 'contents' }}>
      <button
        className={`add-layer ${open ? 'on' : ''}`}
        title="Camada animada: texto, imagem ou componente do GC Motion"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setOpen(open ? null : { left: Math.max(8, Math.min(window.innerWidth - 348, r.left)), bottom: window.innerHeight - r.top + 6 });
        }}
      >
        <Icon.layers /> Camada
      </button>
      {open && (
        <div className="layer-menu" style={{ left: open.left, bottom: open.bottom }}>
          <div className="lm-row">
            <button onClick={() => pick({ kind: 'text' })}><Icon.text /> Texto animado</button>
            {images.length > 0 ? (
              images.map((s) => <button key={s.id} onClick={() => pick({ kind: 'image', sourceId: s.id })}><Icon.image /> {s.label}</button>)
            ) : (
              <span className="lm-hint"><Icon.image /> Imagens aparecem aqui depois de importadas</span>
            )}
          </div>
          {videos.length > 0 && (
            <>
              <div className="lm-title">Vídeo por cima (overlay)</div>
              <div className="lm-row">
                {videos.map((s) => <button key={s.id} onClick={() => pick({ kind: 'video', sourceId: s.id })}><Icon.video /> {s.label}{s.hasAlpha ? ' · alfa' : ''}</button>)}
              </div>
            </>
          )}
          <div className="lm-title">Componentes GC Motion</div>
          {groups.map((g) => (
            <div key={g} className="lm-group">
              <span className="lm-g">{g}</span>
              {COMPONENTS.filter((c) => c.group === g).map((c) => (
                <button key={c.name} onClick={() => pick({ kind: 'component', component: c.name })} title={c.description}>
                  <b>{c.label}</b><small>{c.description}</small>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
