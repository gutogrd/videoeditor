// Propriedades de uma faixa de áudio (música ou efeito sonoro): posição, trecho usado, volume e fades.
import type { AudioTrack, Project } from '../shared/types';
import { round } from '../shared/timeline';
import { Icon } from './icons';

type Update = (fn: (p: Project) => Project) => void;

const N = ({ value, onChange, step = 0.05, min, max }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) => (
  <input type="number" value={Number.isFinite(value) ? round(value, 2) : 0} step={step} min={min} max={max} onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) onChange(v); }} />
);

export function AudioInspector({ project, track, time, update, onRemove }: { project: Project; track: AudioTrack; time: number; update: Update; onRemove: () => void }) {
  const src = project.sources.find((s) => s.id === track.sourceId);
  const max = src?.duration ?? track.out;
  const len = track.out - track.in;
  const set = (patch: Partial<AudioTrack>) => update((p) => ({ ...p, audio: (p.audio ?? []).map((x) => (x.id === track.id ? { ...x, ...patch } : x)) }));
  return (
    <div className="panel-scroll">
      <section>
        <h3>{track.kind === 'music' ? <Icon.music size={13} /> : <Icon.sfx size={13} />} Áudio · {track.kind === 'music' ? 'Música' : 'Efeito sonoro'}</h3>
        <small className="muted" style={{ display: 'block', marginBottom: 8 }}>Fonte: {src?.label ?? track.sourceId} ({round(max, 1)}s)</small>
        <label>Nome<input value={track.name ?? ''} placeholder={src?.label} onChange={(e) => set({ name: e.target.value || undefined })} /></label>
        <div className="row">
          <label>Tipo
            <select value={track.kind} onChange={(e) => set({ kind: e.target.value as AudioTrack['kind'], duck: e.target.value === 'music' ? track.duck : undefined })}>
              <option value="music">Música</option>
              <option value="sfx">Efeito sonoro</option>
            </select>
          </label>
          <label>Pista
            <select value={track.track ?? 0} onChange={(e) => set({ track: Number(e.target.value) })}>
              <option value={0}>1</option>
              <option value={1}>2</option>
            </select>
          </label>
        </div>
      </section>
      <section>
        <h3>Posição e trecho</h3>
        <div className="row">
          <label>Início na timeline (s)<N value={track.start} min={0} onChange={(v) => set({ start: Math.max(0, v) })} /></label>
          <label>Duração (s)<N value={len} min={0.1} onChange={(v) => set({ out: round(Math.min(max, track.in + Math.max(0.1, v))) })} /></label>
        </div>
        <div className="row">
          <label>Usar da fonte: de (s)<N value={track.in} min={0} onChange={(v) => set({ in: round(Math.min(Math.max(0, v), track.out - 0.1)) })} /></label>
          <label>até (s)<N value={track.out} onChange={(v) => set({ out: round(Math.min(max, Math.max(v, track.in + 0.1))) })} /></label>
        </div>
        <button onClick={() => set({ start: round(Math.max(0, time), 2) })}>Início no cursor</button>
      </section>
      <section>
        <h3>Volume e fades</h3>
        <label>Volume · {Math.round(track.volume * 100)}%
          <input type="range" min={0} max={2} step={0.05} value={track.volume} onChange={(e) => set({ volume: Number(e.target.value) })} />
        </label>
        <div className="row">
          <label>Fade in (s)<N value={track.fadeIn ?? 0} min={0} max={len} onChange={(v) => set({ fadeIn: Math.max(0, v) || undefined })} /></label>
          <label>Fade out (s)<N value={track.fadeOut ?? 0} min={0} max={len} onChange={(v) => set({ fadeOut: Math.max(0, v) || undefined })} /></label>
        </div>
        {track.kind === 'music' && (
          <label style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={!!track.duck} onChange={(e) => set({ duck: e.target.checked || undefined })} />
            Abaixar quando houver fala (duck)
          </label>
        )}
      </section>
      <section><button className="danger" onClick={onRemove}><Icon.trash /> Excluir faixa</button></section>
    </div>
  );
}
