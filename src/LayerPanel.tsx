// Propriedades de uma camada (texto animado, imagem ou componente do GC Motion):
// conteúdo, posição, animação de entrada/saída e keyframes, como no Remotion.
import { EASES, LAYER_ANIMS, type Ease, type Keyframe, type Layer, type LayerAnim, type Project } from '../shared/types';
import { round } from '../shared/timeline';
import { transformAt } from './motion/anim';
import { componentDef, type Field } from './motion/components';
import { Icon } from './icons';

type Update = (fn: (p: Project) => Project) => void;

const N = ({ value, onChange, step = 1, min, max }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) => (
  <input type="number" value={Number.isFinite(value) ? round(value, 2) : 0} step={step} min={min} max={max} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v); }} />
);

export function LayerInspector({ project, layer, time, update, onSeek, onRemove, onDuplicate }: {
  project: Project;
  layer: Layer;
  time: number;
  update: Update;
  onSeek: (t: number) => void;
  onRemove: () => void;
  onDuplicate: () => void;
}) {
  const set = (patch: Partial<Layer>) =>
    update((p) => ({ ...p, layers: (p.layers ?? []).map((x) => (x.id === layer.id ? ({ ...x, ...patch } as Layer) : x)) }));
  const tr = { x: 0, y: 0, scale: 1, opacity: 1, rotation: 0, ...layer.transform };
  const setT = (patch: Partial<typeof tr>) => set({ transform: { ...tr, ...patch } });
  const kfs = (layer.keyframes ?? []).slice().sort((a, b) => a.t - b.t);
  const local = round(time - layer.start, 2);
  const inside = time >= layer.start && time < layer.end;
  const setKf = (i: number, patch: Partial<Keyframe>) => set({ keyframes: kfs.map((k, j) => (j === i ? { ...k, ...patch } : k)) });
  const addKf = () => {
    const cur = transformAt(layer, Math.max(0, local));
    const t = Math.max(0, Math.min(layer.end - layer.start, local));
    set({ keyframes: [...kfs.filter((k) => Math.abs(k.t - t) > 0.01), { t, ...roundT(cur), ease: 'gc' as Ease }].sort((a, b) => a.t - b.t) });
  };
  const def = layer.kind === 'component' ? componentDef(layer.component) : undefined;
  const title = layer.kind === 'component' ? def?.label ?? layer.component : layer.kind === 'text' ? 'Texto animado' : layer.kind === 'video' ? 'Vídeo' : 'Imagem';
  const images = project.sources.filter((s) => s.kind === 'image');

  return (
    <div className="panel-scroll">
      <section>
        <h3><Icon.layers size={13} /> Camada · {title}</h3>
        {def && <small className="muted" style={{ marginTop: -4, marginBottom: 10 }}>{def.description}</small>}
        <label>Nome<input value={layer.name ?? ''} placeholder={title} onChange={(e) => set({ name: e.target.value || undefined })} /></label>
        <div className="row">
          <label>Início (s)<N value={layer.start} step={0.05} min={0} onChange={(v) => set({ start: Math.max(0, Math.min(v, layer.end - 0.1)) })} /></label>
          <label>Fim (s)<N value={layer.end} step={0.05} onChange={(v) => set({ end: Math.max(v, layer.start + 0.1) })} /></label>
          <label>Faixa<N value={layer.track + 1} min={1} onChange={(v) => set({ track: Math.max(0, Math.round(v) - 1) })} /></label>
        </div>
        <div className="row">
          <button onClick={() => set({ start: round(Math.min(time, layer.end - 0.1), 2) })}>Início no cursor</button>
          <button onClick={() => set({ end: round(Math.max(time, layer.start + 0.1), 2) })}>Fim no cursor</button>
          <button onClick={() => set({ hidden: !layer.hidden })} title="Ocultar sem apagar"><Icon.eye /> {layer.hidden ? 'Mostrar' : 'Ocultar'}</button>
        </div>
      </section>

      <section>
        <h3>Conteúdo</h3>
        {layer.kind === 'component' && def && (
          def.fields.length ? def.fields.map((f) => <FieldInput key={f.key} f={f} value={layer.props[f.key] ?? def.defaults[f.key]} onChange={(v) => set({ props: { ...layer.props, [f.key]: v } })} />)
            : <small className="muted">Sem campos: ajuste só a duração.</small>
        )}
        {layer.kind === 'text' && (
          <>
            <textarea rows={3} value={layer.text} onChange={(e) => set({ text: e.target.value })} />
            <div className="row">
              <label>Tamanho<N value={layer.size} min={12} max={300} onChange={(v) => set({ size: v })} /></label>
              <label>Peso
                <select value={layer.weight} onChange={(e) => set({ weight: Number(e.target.value) })}>
                  {[400, 500, 600, 700, 800].map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
              </label>
              <label>Fonte
                <select value={layer.font} onChange={(e) => set({ font: e.target.value as 'sans' | 'mono' })}>
                  <option value="sans">Jakarta</option>
                  <option value="mono">Plex Mono</option>
                </select>
              </label>
            </div>
            <div className="row">
              <label>Alinhar
                <select value={layer.align} onChange={(e) => set({ align: e.target.value as 'left' | 'center' | 'right' })}>
                  <option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option>
                </select>
              </label>
              <label>Largura<N value={layer.width ?? 920} min={100} max={2000} step={10} onChange={(v) => set({ width: v })} /></label>
            </div>
            <div className="row">
              <label>Cor<input type="color" value={layer.color.slice(0, 7)} onChange={(e) => set({ color: e.target.value })} /></label>
              <label>
                <span><input type="checkbox" checked={!!layer.background} onChange={(e) => set({ background: e.target.checked ? '#0d9488e6' : undefined })} /> Fundo</span>
                {layer.background && <input type="color" value={layer.background.slice(0, 7)} onChange={(e) => set({ background: e.target.value + (layer.background!.slice(7) || 'e6') })} />}
              </label>
              <label className="inline"><input type="checkbox" checked={!!layer.byWord} onChange={(e) => set({ byWord: e.target.checked })} /> Palavra por palavra</label>
            </div>
          </>
        )}
        {layer.kind === 'video' && (
          <>
            <label>Vídeo
              <select value={layer.sourceId} onChange={(e) => set({ sourceId: e.target.value })}>
                {project.sources.filter((s) => s.kind !== 'image' && s.kind !== 'audio').map((s) => <option key={s.id} value={s.id}>{s.label}{s.hasAlpha ? ' (alfa)' : ''}</option>)}
              </select>
            </label>
            <div className="row">
              <label>Começa em (s da fonte)<N value={layer.in} min={0} step={0.05} onChange={(v) => set({ in: Math.max(0, v) })} /></label>
              <label>Largura (px)<N value={layer.width ?? project.format.width} min={20} max={4000} step={10} onChange={(v) => set({ width: v })} /></label>
            </div>
            <div className="row">
              <label className="inline"><input type="checkbox" checked={layer.mute !== false} onChange={(e) => set({ mute: e.target.checked ? undefined : false })} /> Sem áudio</label>
              <label className="inline"><input type="checkbox" checked={!!layer.loop} onChange={(e) => set({ loop: e.target.checked || undefined })} /> Repetir (loop)</label>
            </div>
            {layer.mute === false && <label>Volume · {Math.round((layer.volume ?? 1) * 100)}%<input type="range" min={0} max={2} step={0.05} value={layer.volume ?? 1} onChange={(e) => set({ volume: Number(e.target.value) })} /></label>}
            <small className="muted">No MP4, o vídeo fica por cima do trecho e abaixo das outras camadas; entrada/saída viram fade e keyframes só valem na prévia.</small>
          </>
        )}
        {layer.kind === 'image' && (
          <>
            <label>Imagem
              <select value={layer.sourceId} onChange={(e) => set({ sourceId: e.target.value })}>
                {images.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </label>
            <div className="row">
              <label>Largura (px)<N value={layer.width} min={20} max={4000} step={10} onChange={(v) => set({ width: v })} /></label>
              <label>Cantos (px)<N value={layer.radius ?? 0} min={0} max={500} onChange={(v) => set({ radius: v })} /></label>
            </div>
          </>
        )}
      </section>

      <section>
        <h3>Posição e escala</h3>
        {kfs.length > 0 && <small className="muted" style={{ marginTop: -4, marginBottom: 8 }}>Esta camada tem keyframes: eles mandam no movimento. Os valores abaixo valem onde o keyframe não define.</small>}
        <div className="row">
          <label>X (px)<N value={tr.x} step={5} onChange={(v) => setT({ x: v })} /></label>
          <label>Y (px)<N value={tr.y} step={5} onChange={(v) => setT({ y: v })} /></label>
          <label>Rotação (°)<N value={tr.rotation} onChange={(v) => setT({ rotation: v })} /></label>
        </div>
        <div className="row">
          <label>Escala (%)<N value={tr.scale * 100} step={5} min={1} onChange={(v) => setT({ scale: v / 100 })} /></label>
          <label>Opacidade (%)<N value={tr.opacity * 100} step={5} min={0} max={100} onChange={(v) => setT({ opacity: Math.max(0, Math.min(1, v / 100)) })} /></label>
        </div>
      </section>

      <section>
        <h3>Animação</h3>
        <AnimRow label="Entrada" value={layer.enter} onChange={(v) => set({ enter: v })} />
        <AnimRow label="Saída" value={layer.exit} onChange={(v) => set({ exit: v })} />
      </section>

      <section>
        <div className="row spread"><h3 style={{ margin: 0 }}><Icon.keyframe size={12} /> Keyframes</h3>
          <button onClick={addKf} disabled={!inside} title={inside ? 'Grava a posição atual neste ponto' : 'Leve o cursor para dentro da camada'}><Icon.plus /> No cursor ({fmt(local)})</button>
        </div>
        {!kfs.length && <small className="muted">Como no Remotion: marque pontos no tempo com posição, escala, opacidade e rotação; o movimento entre eles é calculado com a curva escolhida.</small>}
        {kfs.map((k, i) => (
          <div key={i} className={`kf-card ${Math.abs(k.t - local) < 0.02 ? 'on' : ''}`}>
            <div className="row spread">
              <button className="time-link" onClick={() => onSeek(layer.start + k.t)}>{fmt(k.t)}</button>
              <select value={k.ease ?? 'gc'} onChange={(e) => setKf(i, { ease: e.target.value as Ease })} title="Curva até o próximo keyframe">
                {EASES.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
              </select>
              <button className="danger" onClick={() => set({ keyframes: kfs.filter((_, j) => j !== i) })} title="Apagar keyframe"><Icon.trash /></button>
            </div>
            <div className="row kf-vals">
              <label>t (s)<N value={k.t} step={0.05} min={0} onChange={(v) => setKf(i, { t: Math.max(0, v) })} /></label>
              <label>X<N value={k.x ?? tr.x} step={5} onChange={(v) => setKf(i, { x: v })} /></label>
              <label>Y<N value={k.y ?? tr.y} step={5} onChange={(v) => setKf(i, { y: v })} /></label>
              <label>Esc.%<N value={(k.scale ?? tr.scale) * 100} step={5} onChange={(v) => setKf(i, { scale: v / 100 })} /></label>
              <label>Op.%<N value={(k.opacity ?? tr.opacity) * 100} step={5} onChange={(v) => setKf(i, { opacity: Math.max(0, Math.min(1, v / 100)) })} /></label>
              <label>Rot.<N value={k.rotation ?? tr.rotation} onChange={(v) => setKf(i, { rotation: v })} /></label>
            </div>
          </div>
        ))}
      </section>

      <section className="actions">
        <button onClick={onDuplicate}>Duplicar</button>
        <button className="danger" onClick={onRemove}>Excluir camada</button>
      </section>
    </div>
  );
}

const fmt = (s: number) => `${s.toFixed(2).replace('.', ',')}s`;
const roundT = (t: ReturnType<typeof transformAt>) => ({
  x: round(t.x, 1), y: round(t.y, 1), scale: round(t.scale, 3), opacity: round(t.opacity, 3), rotation: round(t.rotation, 1),
});

function AnimRow({ label, value, onChange }: { label: string; value?: { anim: LayerAnim; duration: number }; onChange: (v: { anim: LayerAnim; duration: number }) => void }) {
  const v = value ?? { anim: 'none' as LayerAnim, duration: 0.4 };
  return (
    <div className="row">
      <label>{label}
        <select value={v.anim} onChange={(e) => onChange({ ...v, anim: e.target.value as LayerAnim })}>
          {LAYER_ANIMS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </label>
      <label style={{ maxWidth: 90 }}>Duração<N value={v.duration} step={0.05} min={0.05} onChange={(d) => onChange({ ...v, duration: Math.max(0.05, d) })} /></label>
    </div>
  );
}

function FieldInput({ f, value, onChange }: { f: Field; value: string | number | boolean | undefined; onChange: (v: string | number | boolean) => void }) {
  if (f.type === 'bool') return <label className="inline" style={{ marginBottom: 8 }}><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {f.label}</label>;
  return (
    <label>
      {f.label}
      {f.type === 'textarea' ? (
        <textarea rows={Math.min(6, Math.max(2, String(value ?? '').split('\n').length))} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
      ) : f.type === 'select' ? (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : f.type === 'number' ? (
        <input type="number" value={Number(value ?? 0)} step="any" onChange={(e) => onChange(Number(e.target.value))} />
      ) : (
        <input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
      )}
      {f.hint && <small className="muted" style={{ marginTop: 2 }}>{f.hint}</small>}
    </label>
  );
}
