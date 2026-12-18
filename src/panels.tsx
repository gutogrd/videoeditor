import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { LayerInspector } from './LayerPanel';
import { AudioInspector } from './AudioPanel';
import { FORMATS, TRANSITIONS, type Clip, type Note, type Project, type TextOverlay, type TransitionType } from '../shared/types';
import { clipLength, fmtTime } from '../shared/timeline';
import { backend, type RenderFile, type RenderJob, type RenderOpts } from './backend';
import type { Selection } from './Timeline';

type Update = (fn: (p: Project) => Project) => void;

// porcentagem de zoom (100 a 300%), guardada como fator (1 a 3)
const Pct = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => (
  <input
    type="number"
    min={100}
    max={300}
    step={5}
    value={Math.round(value * 100)}
    onChange={(e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v) && v > 0) onChange(Math.min(3, Math.max(1, v / 100)));
    }}
  />
);

const Num = ({ value, onChange, step = 0.01, min, max }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) => (
  <input type="number" value={Number(value.toFixed(3))} step={step} min={min} max={max} onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))} />
);

/* ---------------- Projeto + fontes ---------------- */

/** aba Projeto: nome, formato e briefing */
export function ProjectInfoPanel({ project, update }: { project: Project; update: Update }) {
  const fmt = FORMATS.findIndex((f) => f.width === project.format.width && f.height === project.format.height);
  return (
    <div className="panel-scroll">
      <section>
        <h3>Projeto</h3>
        <label>Nome<input value={project.name} onChange={(e) => update((p) => ({ ...p, name: e.target.value }))} /></label>
        <label>
          Formato
          <select
            value={fmt}
            onChange={(e) => {
              const f = FORMATS[Number(e.target.value)];
              update((p) => ({ ...p, format: { ...p.format, width: f.width, height: f.height } }));
            }}
          >
            {FORMATS.map((f, i) => <option key={i} value={i}>{f.label}</option>)}
            {fmt < 0 && <option value={-1}>{project.format.width}x{project.format.height}</option>}
          </select>
        </label>
        <label>
          Briefing / roteiro
          <textarea
            rows={5}
            placeholder="Cole o roteiro ou o objetivo do anúncio. O Claude lê isso antes de editar."
            value={project.brief ?? ''}
            onChange={(e) => update((p) => ({ ...p, brief: e.target.value }))}
          />
        </label>
      </section>
    </div>
  );
}

/** aba Mídia: envio e lista das fontes (vídeo, imagem, áudio) */
export function MediaPanel({ slug, project, update, onAddSource, onUpload, uploading }: {
  slug: string;
  project: Project;
  update: Update;
  onAddSource: (sourceId: string) => void;
  onUpload: (files: FileList) => void;
  uploading: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className="panel-scroll">
      <section>
        <h3>Mídia</h3>
        {!backend.canUpload && <p className="hint-box">Para adicionar vídeos, envie os brutos no chat do Claude. Eles aparecem aqui.</p>}
        {backend.canUpload && <div
          className={`dropzone ${over ? 'over' : ''}`}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) onUpload(e.dataTransfer.files); }}
        >
          {uploading ?? 'Arraste vídeos, imagens ou áudio aqui, ou clique para escolher'}
          <input ref={input} type="file" accept="video/*,audio/*,image/png,image/jpeg,image/webp,image/svg+xml" multiple hidden onChange={(e) => e.target.files && onUpload(e.target.files)} />
        </div>}
        <ul className="sources">
          {project.sources.map((s) => (
            <li key={s.id}>
              {s.kind === 'audio' ? <span className="src-thumb src-audio"><Icon.music size={20} /></span> : s.kind === 'image' ? <img className="src-thumb" src={backend.mediaUrl(slug, s.file)} alt="" /> : <video src={backend.mediaUrl(slug, s.file) + '#t=0.5'} preload="metadata" muted />}
              <div className="src-info">
                <input
                  className="src-label"
                  value={s.label}
                  onChange={(e) => update((p) => ({ ...p, sources: p.sources.map((x) => (x.id === s.id ? { ...x, label: e.target.value } : x)) }))}
                />
                <small>{s.kind === 'audio' ? `áudio · ${fmtTime(s.duration)}` : s.kind === 'image' ? `imagem · ${s.width}x${s.height}` : `${fmtTime(s.duration)} · ${s.width}x${s.height}${s.hasAudio ? '' : ' · sem áudio'}`}</small>
              </div>
              <button title={s.kind === 'audio' ? 'Inserir como faixa de áudio no cursor' : s.kind === 'image' ? 'Inserir como camada no cursor' : 'Adicionar ao fim da timeline'} onClick={() => onAddSource(s.id)}><Icon.plus /></button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/* ---------------- Propriedades ---------------- */

export function Inspector({ project, selection, time, update, actions, onSeek }: {
  project: Project;
  selection: Selection;
  time: number;
  update: Update;
  actions: {
    moveClip: (id: string, d: -1 | 1) => void;
    duplicateClip: (id: string) => void;
    remove: () => void;
    removeSilences: (id: string) => void;
    duplicateLayer: (id: string) => void;
  };
  onSeek: (t: number) => void;
}) {
  if (!selection) return <div className="panel-scroll"><p className="hint">Selecione um trecho, texto ou observação na timeline.</p><Shortcuts /></div>;

  if (selection.kind === 'clip') {
    const c = project.clips.find((x) => x.id === selection.id);
    if (!c) return null;
    const src = project.sources.find((s) => s.id === c.sourceId);
    const set = (patch: Partial<Clip>) => update((p) => ({ ...p, clips: p.clips.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) }));
    const idx = project.clips.indexOf(c);
    return (
      <div className="panel-scroll">
        <section>
          <h3>Trecho {idx + 1}</h3>
          <label>Nome<input autoFocus={false} id="clip-name" value={c.name ?? ''} placeholder="ex.: Gancho A, CTA" onChange={(e) => set({ name: e.target.value })} /></label>
          <div className="row">
            <label>Entrada (s)<Num value={c.in} min={0} onChange={(v) => set({ in: Math.max(0, Math.min(v, c.out - 0.1)) })} /></label>
            <label>Saída (s)<Num value={c.out} max={src?.duration} onChange={(v) => set({ out: Math.min(src?.duration ?? v, Math.max(v, c.in + 0.1)) })} /></label>
          </div>
          <small className="muted">Fonte: {src?.label} · duração {clipLength(c).toFixed(2)}s</small>
        </section>
        <section>
          <h3>Transição de entrada</h3>
          {idx === 0 ? <small className="muted">É o primeiro trecho: não há transição de entrada.</small> : (
            <div className="row">
              <select
                value={c.transition?.type ?? 'cut'}
                onChange={(e) => {
                  const type = e.target.value as TransitionType;
                  set({ transition: type === 'cut' ? undefined : { type, duration: c.transition?.duration ?? 0.4 } });
                }}
              >
                {TRANSITIONS.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
              </select>
              {c.transition && c.transition.type !== 'cut' && (
                <label className="inline">Duração<Num value={c.transition.duration} step={0.05} min={0.05} onChange={(v) => set({ transition: { ...c.transition!, duration: Math.max(0.05, v) } })} /></label>
              )}
            </div>
          )}
        </section>
        <section>
          <h3>Imagem e som</h3>
          <label>
            Enquadramento
            <select value={c.fit ?? 'cover'} onChange={(e) => set({ fit: e.target.value as Clip['fit'] })}>
              <option value="cover">Preencher (corta as sobras)</option>
              <option value="contain">Mostrar tudo (com faixas)</option>
            </select>
          </label>
          <label className="inline zoom-toggle">
            <input
              type="checkbox"
              checked={c.zoomTo !== undefined}
              onChange={(e) => set(e.target.checked ? { zoom: c.zoom ?? 1, zoomTo: Math.min(3, Math.round(((c.zoom ?? 1) + 0.2) * 100) / 100) } : { zoomTo: undefined })}
            />
            Zoom progressivo
          </label>
          {c.zoomTo === undefined ? (
            <label>Zoom {((c.zoom ?? 1) * 100).toFixed(0)}%<input type="range" min={1} max={2} step={0.05} value={c.zoom ?? 1} onChange={(e) => set({ zoom: Number(e.target.value) })} /></label>
          ) : (
            <>
              <div className="row zoom-range">
                <label>De (%)<Pct value={c.zoom ?? 1} onChange={(v) => set({ zoom: v })} /></label>
                <span className="zoom-arrow">→</span>
                <label>Até (%)<Pct value={c.zoomTo} onChange={(v) => set({ zoomTo: v })} /></label>
              </div>
              <small className="muted">Do início ao fim do trecho, sempre no centro. 100% = sem zoom; até 300%. Para afastar, coloque o "Até" menor que o "De".</small>
            </>
          )}
          <label>Volume {((c.volume ?? 1) * 100).toFixed(0)}%<input type="range" min={0} max={2} step={0.05} value={c.volume ?? 1} onChange={(e) => set({ volume: Number(e.target.value) })} /></label>
        </section>
        <section className="actions">
          <button onClick={() => actions.moveClip(c.id, -1)}>← Mover</button>
          <button onClick={() => actions.moveClip(c.id, 1)}>Mover →</button>
          <button onClick={() => actions.duplicateClip(c.id)}>Duplicar</button>
          <button onClick={() => actions.removeSilences(c.id)}>Remover silêncios</button>
          <button className="danger" onClick={actions.remove}>Excluir</button>
        </section>
      </div>
    );
  }

  if (selection.kind === 'audio') {
    const a = (project.audio ?? []).find((x) => x.id === selection.id);
    if (!a) return null;
    return <AudioInspector project={project} track={a} time={time} update={update} onRemove={actions.remove} />;
  }

  if (selection.kind === 'layer') {
    const l = (project.layers ?? []).find((x) => x.id === selection.id);
    if (!l) return null;
    return <LayerInspector project={project} layer={l} time={time} update={update} onSeek={onSeek} onRemove={actions.remove} onDuplicate={() => actions.duplicateLayer(l.id)} />;
  }

  if (selection.kind === 'text') {
    const t = project.texts.find((x) => x.id === selection.id);
    if (!t) return null;
    const set = (patch: Partial<TextOverlay>) => update((p) => ({ ...p, texts: p.texts.map((x) => (x.id === t.id ? { ...x, ...patch } : x)) }));
    return (
      <div className="panel-scroll">
        <section>
          <h3>Texto</h3>
          <textarea rows={3} value={t.text} onChange={(e) => set({ text: e.target.value })} />
          <div className="row">
            <label>Início<Num value={t.start} onChange={(v) => set({ start: Math.max(0, v) })} /></label>
            <label>Fim<Num value={t.end} onChange={(v) => set({ end: Math.max(t.start + 0.1, v) })} /></label>
          </div>
          <div className="row">
            <button onClick={() => set({ start: Math.min(time, t.end - 0.1) })}>Início no cursor</button>
            <button onClick={() => set({ end: Math.max(time, t.start + 0.1) })}>Fim no cursor</button>
          </div>
        </section>
        <section>
          <h3>Estilo</h3>
          <label>
            Posição
            <select value={t.position} onChange={(e) => set({ position: e.target.value as TextOverlay['position'] })}>
              <option value="top">Topo</option>
              <option value="center">Centro</option>
              <option value="bottom">Base</option>
            </select>
          </label>
          <label>Tamanho {t.size}px<input type="range" min={24} max={160} step={2} value={t.size} onChange={(e) => set({ size: Number(e.target.value) })} /></label>
          <div className="row">
            <label>Cor<input type="color" value={t.color.slice(0, 7)} onChange={(e) => set({ color: e.target.value })} /></label>
            <label>
              <span><input type="checkbox" checked={!!t.background} onChange={(e) => set({ background: e.target.checked ? '#000000b3' : undefined })} /> Fundo</span>
              {t.background && <input type="color" value={t.background.slice(0, 7)} onChange={(e) => set({ background: e.target.value + (t.background!.slice(7) || 'b3') })} />}
            </label>
          </div>
        </section>
        <section className="actions"><button className="danger" onClick={actions.remove}>Excluir texto</button></section>
      </div>
    );
  }

  const n = project.notes.find((x) => x.id === selection.id);
  if (!n) return null;
  return (
    <div className="panel-scroll">
      <NoteCard note={n} update={update} />
      <section className="actions"><button className="danger" onClick={actions.remove}>Excluir observação</button></section>
    </div>
  );
}

function Shortcuts() {
  const rows: [string, string][] = [
    ['Espaço', 'tocar / pausar'],
    ['S', 'cortar no cursor'],
    ['Q / W', 'aparar início / fim até o cursor'],
    ['Delete', 'excluir selecionado'],
    ['N', 'nova observação'],
    ['T', 'novo texto'],
    ['← →', 'quadro a quadro (Shift: 1s)'],
    ['↑ ↓', 'trecho anterior / próximo'],
    ['Ctrl+Z / Ctrl+Shift+Z', 'desfazer / refazer'],
    ['Duplo clique', 'renomear trecho'],
  ];
  return (
    <section>
      <h3>Atalhos</h3>
      <table className="shortcuts"><tbody>{rows.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody></table>
    </section>
  );
}

/* ---------------- Observações ---------------- */

function NoteCard({ note, update, onSeek }: { note: Note; update: Update; onSeek?: (t: number) => void }) {
  const set = (patch: Partial<Note>) => update((p) => ({ ...p, notes: p.notes.map((x) => (x.id === note.id ? { ...x, ...patch } : x)) }));
  return (
    <div className={`note-card ${note.status} ${note.author}`}>
      <div className="note-head">
        <button className="time-link" onClick={() => onSeek?.(note.time)}>
          {fmtTime(note.time, true)}{note.end !== undefined ? ` – ${fmtTime(note.end, true)}` : ''}
        </button>
        <span className="who">{note.author === 'claude' ? <><Icon.claude size={13} /> Claude</> : <><Icon.user size={13} /> Você</>}</span>
        <label className="done-toggle">
          <input type="checkbox" checked={note.status === 'done'} onChange={(e) => set({ status: e.target.checked ? 'done' : 'open' })} /> resolvida
        </label>
      </div>
      <textarea rows={2} value={note.text} onChange={(e) => set({ text: e.target.value })} />
      {note.reply && <div className="reply">↳ {note.reply}</div>}
    </div>
  );
}

export function NotesPanel({ project, time, selection, update, onSeek, composeSignal }: {
  project: Project;
  time: number;
  selection: Selection;
  update: Update;
  onSeek: (t: number) => void;
  composeSignal: number;
}) {
  const [text, setText] = useState('');
  const [linkClip, setLinkClip] = useState(true);
  const [filter, setFilter] = useState<'open' | 'all'>('all');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (composeSignal) box.current?.focus();
  }, [composeSignal]);

  const selectedClip = selection?.kind === 'clip' ? selection.id : undefined;
  const add = () => {
    if (!text.trim()) return;
    const note: Note = {
      id: 'n' + Math.random().toString(36).slice(2, 8),
      time: Math.round(time * 100) / 100,
      clipId: linkClip ? selectedClip : undefined,
      text: text.trim(),
      author: 'user',
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    update((p) => ({ ...p, notes: [...p.notes, note] }));
    setText('');
  };
  const notes = [...project.notes].filter((n) => filter === 'all' || n.status === 'open').sort((a, b) => a.time - b.time);
  const open = project.notes.filter((n) => n.status === 'open').length;
  return (
    <div className="panel-scroll">
      <section>
        <h3>Nova observação em {fmtTime(time, true)}</h3>
        <textarea
          ref={box}
          rows={3}
          placeholder='Ex.: "tira esse respiro", "usar o gancho B aqui", "colocar legenda nessa fala"'
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) add();
            if (e.key === 'Escape') (e.target as HTMLElement).blur();
          }}
        />
        <div className="row">
          {selectedClip && <label className="inline"><input type="checkbox" checked={linkClip} onChange={(e) => setLinkClip(e.target.checked)} /> ligar ao trecho selecionado</label>}
          <button className="primary" onClick={add}>Adicionar (Ctrl+Enter)</button>
        </div>
        <small className="muted">As observações abertas são o pedido para o Claude. Diga “aplica as observações” no chat.</small>
      </section>
      <section>
        <div className="row spread">
          <h3>{open} aberta{open === 1 ? '' : 's'} · {project.notes.length} no total</h3>
          <select value={filter} onChange={(e) => setFilter(e.target.value as 'open' | 'all')}>
            <option value="all">Todas</option>
            <option value="open">Só abertas</option>
          </select>
        </div>
        {notes.map((n) => <NoteCard key={n.id} note={n} update={update} onSeek={onSeek} />)}
      </section>
    </div>
  );
}

/* ---------------- Exportar (fila de render) ---------------- */

const QUALITY = [
  { crf: 15, label: 'Alta (arquivo maior)' },
  { crf: 20, label: 'Padrão (Meta Ads / TikTok)' },
  { crf: 28, label: 'Leve (para revisar no celular)' },
];
const STATE: Record<string, string> = { queued: 'Na fila', running: 'Renderizando', done: 'Pronto', error: 'Erro', canceled: 'Cancelado', idle: '' };

export function ExportPanel({ slug, flush, name, time, total }: { slug: string; flush: () => Promise<void>; name: string; time: number; total: number }) {
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [renders, setRenders] = useState<RenderFile[]>([]);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState<'mp4' | 'gif' | 'png'>('mp4');
  const [crf, setCrf] = useState(20);
  const [ranged, setRanged] = useState(false);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(Math.round(total * 100) / 100);
  const refresh = () => backend.renders(slug).then(setRenders).catch(() => {});
  const poll = () => backend.queue(slug).then(setJobs).catch(() => {});
  useEffect(() => {
    refresh();
    poll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  const active = jobs.some((j) => j.state === 'queued' || j.state === 'running');
  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => {
      const js = await backend.queue(slug).catch(() => null);
      if (!js) return;
      setJobs((prev) => {
        if (js.some((j) => j.state === 'done' && prev.find((p) => p.id === j.id)?.state !== 'done')) refresh();
        return js;
      });
    }, 700);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, slug]);

  const opts = (): RenderOpts =>
    format === 'png' ? { format, from: Math.round(time * 1000) / 1000 } : { format, crf, ...(ranged ? { from, to } : {}) };
  const add = async () => {
    await flush();
    setError(null);
    try {
      const j = await backend.render(slug, opts());
      setJobs((x) => [j, ...x]);
    } catch (e: any) {
      setError(e.message);
    }
  };
  const describe = () => {
    const o = opts();
    if (o.format === 'png') return `um PNG do quadro em ${fmtTime(o.from ?? 0, true)}`;
    const what = o.format === 'gif' ? 'um GIF' : 'o MP4';
    const q = QUALITY.find((x) => x.crf === o.crf)?.label.split(' (')[0].toLowerCase();
    return `${what}${o.format === 'mp4' ? ` em qualidade ${q} (CRF ${o.crf})` : ''}${ranged ? ` só de ${fmtTime(from, true)} a ${fmtTime(to, true)}` : ''}`;
  };
  const ask = `Renderiza ${describe()} do projeto "${name}" (${slug}) e aplica as observações abertas antes.`;

  return (
    <div className="panel-scroll">
      <section>
        <h3><Icon.export size={13} /> Exportar</h3>
        <label>Formato
          <select value={format} onChange={(e) => setFormat(e.target.value as 'mp4' | 'gif' | 'png')}>
            <option value="mp4">MP4 (H.264 + AAC)</option>
            <option value="gif">GIF (540 px, 15 fps, sem som)</option>
            <option value="png">PNG do quadro no cursor</option>
          </select>
        </label>
        {format === 'mp4' && (
          <label>Qualidade
            <select value={crf} onChange={(e) => setCrf(Number(e.target.value))}>
              {QUALITY.map((q) => <option key={q.crf} value={q.crf}>{q.label}</option>)}
            </select>
          </label>
        )}
        {format === 'png' ? (
          <small className="muted" style={{ marginBottom: 10 }}>Quadro em {fmtTime(time, true)} (leve o cursor até o ponto desejado).</small>
        ) : (
          <>
            <label className="inline" style={{ marginBottom: 8 }}><input type="checkbox" checked={ranged} onChange={(e) => setRanged(e.target.checked)} /> Só um trecho</label>
            {ranged && (
              <div className="row">
                <label>De (s)<input type="number" step={0.1} min={0} value={from} onChange={(e) => setFrom(Math.max(0, Number(e.target.value)))} /></label>
                <label>Até (s)<input type="number" step={0.1} value={to} onChange={(e) => setTo(Math.max(from + 0.1, Number(e.target.value)))} /></label>
                <button onClick={() => setFrom(Math.round(time * 100) / 100)} title="Início no cursor">⇤ cursor</button>
                <button onClick={() => setTo(Math.round(time * 100) / 100)} title="Fim no cursor">cursor ⇥</button>
              </div>
            )}
          </>
        )}
        {backend.canRender ? (
          <>
            <button className="primary big" onClick={add}><Icon.queue /> Adicionar à fila</button>
            {error && <pre className="error">{error}</pre>}
            <small className="muted">Camadas e componentes do GC Motion são desenhados quadro a quadro, como no Remotion. Os arquivos ficam em projects/{slug}/renders/.</small>
          </>
        ) : (
          <>
            <p className="hint-box">O render roda do lado do Claude. Peça no chat:</p>
            <blockquote className="ask">{ask}</blockquote>
            <button
              className="primary big"
              onClick={async () => {
                await flush();
                try {
                  await navigator.clipboard.writeText(ask);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  /* área de transferência bloqueada: o texto está visível acima */
                }
              }}
            >
              {copied ? <><Icon.check /> Copiado</> : 'Copiar pedido'}
            </button>
          </>
        )}
      </section>
      {backend.canRender && (
        <section>
          <div className="row spread"><h3 style={{ margin: 0 }}>Fila</h3>{jobs.some((j) => !['queued', 'running'].includes(j.state)) && <button onClick={() => backend.clearQueue().then(poll)}>Limpar prontos</button>}</div>
          {!jobs.length && <small className="muted">Nada na fila.</small>}
          {jobs.map((j) => (
            <div key={j.id} className={`queue-item q-${j.state}`}>
              <div className="row spread">
                <span className="q-out">{j.output?.replace('renders/', '')}</span>
                <span className="q-state">{STATE[j.state]}{j.state === 'running' ? ` ${Math.round(j.progress * 100)}%` : ''}</span>
              </div>
              {(j.state === 'running' || j.state === 'queued') && <div className="progress"><div style={{ width: `${j.progress * 100}%` }} /></div>}
              {j.state === 'queued' && <button onClick={() => backend.cancel(j.id!).then(poll)}>Cancelar</button>}
              {j.state === 'error' && <pre className="error">{j.error}</pre>}
            </div>
          ))}
        </section>
      )}
      <section>
        <div className="row spread"><h3 style={{ margin: 0 }}>Renderizados</h3><button onClick={refresh}>Atualizar</button></div>
        {!renders.length && <small className="muted">Nenhum arquivo exportado ainda.</small>}
        {renders.map((r, i) => (
          <div key={r.file} className="render-item">
            {i === 0 && (/\.(png|gif)$/i.test(r.file) ? <img src={r.url} alt="" style={{ width: '100%', borderRadius: 6 }} /> : <video src={r.url} controls preload="metadata" />)}
            {backend.canRender ? <a href={r.url} download>{r.file.replace('renders/', '')}</a> : <span>{r.file.replace('renders/', '')}</span>}
            <small className="muted">{new Date(r.mtime).toLocaleString('pt-BR')}</small>
          </div>
        ))}
      </section>
    </div>
  );
}
