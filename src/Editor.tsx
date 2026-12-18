import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import logo from './assets/logo-gc.png';
import { Icon, TransitionIcon } from './icons';
import { TRANSITIONS, uid, type AudioTrack, type Layer, type Project, type TransitionType } from '../shared/types';
import { componentDef } from './motion/components';
import { AddLayerButton } from './AddLayer';
import { fmtTime, layout, totalDuration } from '../shared/timeline';
import * as ops from '../shared/ops';
import { backend } from './backend';
import { useProject } from './useProject';
import { Preview } from './Preview';
import { PlayerBar } from './PlayerBar';
import { Timeline, type Selection } from './Timeline';
import { ExportPanel, Inspector, MediaPanel, NotesPanel, ProjectInfoPanel } from './panels';

type Tab = 'project' | 'media' | 'props' | 'notes' | 'export';
const TABS: { id: Tab; label: string; icon: keyof typeof Icon }[] = [
  { id: 'project', label: 'Projeto', icon: 'rename' },
  { id: 'media', label: 'Mídia', icon: 'video' },
  { id: 'props', label: 'Propriedades', icon: 'keyframe' },
  { id: 'notes', label: 'Prompt de edição', icon: 'note' },
  { id: 'export', label: 'Exportar', icon: 'export' },
];
const tabKey = (slug: string) => `moviemate:tab:${slug}`;

export function Editor({ slug, onExit }: { slug: string; onExit: () => void }) {
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef(0);
  const showToast = useCallback((m: string) => {
    setToast(m);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3500);
  }, []);
  const { project, update, checkpoint, undo, redo, flush, saveState, replaceFromServer } = useProject(slug, showToast);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pvVol, setPvVol] = useState(1); // volume só da prévia
  const [pvMuted, setPvMuted] = useState(false);
  const [stageW, setStageW] = useState(320);
  const [selection, setSelection] = useState<Selection>(null);
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const v = localStorage.getItem(tabKey(slug)) as Tab | null;
      if (v && TABS.some((t) => t.id === v)) return v;
    } catch { /* sem localStorage */ }
    return 'props';
  });
  const tabChosen = useRef(false);
  const [pps, setPps] = useState(40);
  const [compose, setCompose] = useState(0);
  const [uploading, setUploading] = useState<string | null>(null);

  const total = project ? totalDuration(project) : 0;

  // lembra a última aba por projeto; projeto novo (sem mídia) abre em Mídia
  useEffect(() => {
    try { localStorage.setItem(tabKey(slug), tab); } catch { /* ignora */ }
  }, [slug, tab]);
  useEffect(() => {
    if (!project || tabChosen.current) return;
    tabChosen.current = true;
    if (!project.sources.length) setTab('media');
  }, [project]);

  // ao abrir, ajusta o zoom para a timeline inteira caber na tela
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !project || total <= 0) return;
    fitted.current = true;
    setPps(Math.max(5, Math.min(200, (window.innerWidth - 40) / (total + 1))));
  }, [project, total]);
  const fps = project?.format.fps ?? 30;

  const seek = useCallback((t: number) => {
    setPlaying(false);
    setTime(Math.max(0, t));
  }, []);

  // ---------- ações ----------
  const act = useMemo(() => {
    const live = (fn: (p: Project) => Project) => update(fn, { history: false });
    return {
      live,
      split: () => {
        let newId: string | undefined;
        update((p) => {
          const r = ops.splitAt(p, time);
          newId = r.newClipId;
          return r.project;
        });
        setTimeout(() => newId && setSelection({ kind: 'clip', id: newId }));
      },
      trimStart: () => {
        update((p) => ops.trimStartAt(p, time));
      },
      trimEnd: () => update((p) => ops.trimEndAt(p, time)),
      remove: () => {
        if (!selection) return;
        update((p) => {
          if (selection.kind === 'clip') return ops.removeClip(p, selection.id);
          if (selection.kind === 'text') return { ...p, texts: p.texts.filter((x) => x.id !== selection.id) };
          if (selection.kind === 'layer') return { ...p, layers: (p.layers ?? []).filter((x) => x.id !== selection.id) };
          if (selection.kind === 'audio') return { ...p, audio: (p.audio ?? []).filter((x) => x.id !== selection.id) };
          return { ...p, notes: p.notes.filter((x) => x.id !== selection.id) };
        });
        setSelection(null);
      },
      moveClip: (id: string, d: -1 | 1) => update((p) => ops.moveClip(p, id, d)),
      /** insere uma camada no cursor, na primeira faixa livre naquele intervalo */
      addLayer: (spec: { kind: 'text' } | { kind: 'image'; sourceId: string } | { kind: 'video'; sourceId: string } | { kind: 'component'; component: string }) => {
        const id = uid('l');
        update((p) => {
          const def = spec.kind === 'component' ? componentDef(spec.component) : undefined;
          const start = Math.round(time * 100) / 100;
          const vsrc = spec.kind === 'video' ? p.sources.find((x) => x.id === spec.sourceId) : undefined;
          const end = Math.round((time + (vsrc ? Math.max(0.5, vsrc.duration) : def?.duration ?? 3)) * 100) / 100;
          const ls = p.layers ?? [];
          let track = 0;
          while (ls.some((l) => l.track === track && l.start < end && l.end > start)) track++;
          const base = { id, track, start, end, enter: { anim: 'fade' as const, duration: 0.3 }, exit: { anim: 'fade' as const, duration: 0.25 } };
          const layer: Layer =
            spec.kind === 'component'
              ? { ...base, kind: 'component', component: spec.component, props: { ...(def?.defaults ?? {}) }, enter: { anim: 'none', duration: 0.3 }, exit: { anim: 'fade', duration: 0.3 } }
              : spec.kind === 'video'
                ? { ...base, kind: 'video', sourceId: spec.sourceId, in: 0, width: p.format.width, enter: { anim: 'fade', duration: 0.2 }, exit: { anim: 'fade', duration: 0.2 } }
              : spec.kind === 'image'
                ? { ...base, kind: 'image', sourceId: spec.sourceId, width: 600, radius: 24, enter: { anim: 'pop', duration: 0.4 } }
                : { ...base, kind: 'text', text: 'Texto animado', size: 96, weight: 800, color: '#ffffff', align: 'center', font: 'sans', width: 920, byWord: true, enter: { anim: 'rise', duration: 0.4 } };
          return { ...p, layers: [...ls, layer] };
        });
        setSelection({ kind: 'layer', id });
        setTab('props');
      },
      /** insere uma fonte de áudio como faixa no cursor, na primeira pista livre */
      addAudio: (sourceId: string) => {
        const id = uid('a');
        update((p) => {
          const src = p.sources.find((x) => x.id === sourceId);
          if (!src) return p;
          const as = p.audio ?? [];
          const start = Math.round(time * 100) / 100;
          const kind: AudioTrack['kind'] = src.duration > 8 ? 'music' : 'sfx';
          const dur = Math.round(Math.max(0.1, kind === 'music' ? Math.min(src.duration, Math.max(1, totalDuration(p) - start || src.duration)) : src.duration) * 100) / 100;
          const busy = (tr: number) => as.some((x) => (x.track ?? 0) === tr && x.start < start + dur && x.start + (x.out - x.in) > start);
          const track = busy(0) && !busy(1) ? 1 : 0;
          const a: AudioTrack = { id, kind, sourceId, start, in: 0, out: dur, volume: kind === 'music' ? 0.5 : 1, fadeIn: kind === 'music' ? 1 : undefined, fadeOut: kind === 'music' ? 1.5 : undefined, duck: kind === 'music' ? true : undefined, name: src.label, track };
          return { ...p, audio: [...as, a] };
        });
        setSelection({ kind: 'audio', id });
        setTab('props');
      },
      duplicateLayer: (id: string) => {
        const nid = uid('l');
        update((p) => {
          const l = (p.layers ?? []).find((x) => x.id === id);
          if (!l) return p;
          const len = l.end - l.start;
          return { ...p, layers: [...(p.layers ?? []), { ...l, id: nid, start: l.end, end: Math.round((l.end + len) * 100) / 100 }] };
        });
        setSelection({ kind: 'layer', id: nid });
      },
      duplicateClip: (id: string) => update((p) => ops.duplicateClip(p, id)),
      addText: () => {
        const id = uid('t');
        update((p) => ({
          ...p,
          texts: [...p.texts, { id, text: 'Texto', start: Math.round(time * 100) / 100, end: Math.round((time + 2.5) * 100) / 100, position: 'center', size: 72, color: '#ffffff' }],
        }));
        setSelection({ kind: 'text', id });
        setTab('props');
      },
      note: () => {
        setTab('notes');
        setCompose((x) => x + 1);
      },
      rename: (clipId: string) => {
        // a página do Claude não permite window.prompt: foca o campo de nome em Propriedades
        setSelection({ kind: 'clip', id: clipId });
        setTab('props');
        setTimeout(() => {
          const el = document.getElementById('clip-name') as HTMLInputElement | null;
          el?.focus();
          el?.select();
        }, 30);
      },
      setTransition: (type: TransitionType) => {
        if (selection?.kind !== 'clip') return showToast('Selecione o trecho que recebe a transição');
        update((p) => ops.updateClip(p, selection.id, { transition: type === 'cut' ? undefined : { type, duration: 0.4 } }));
      },
      removeSilences: async (clipId: string) => {
        const p = project;
        const c = p?.clips.find((x) => x.id === clipId);
        if (!p || !c) return;
        showToast('Procurando silêncios…');
        try {
          const silences = await backend.silences(slug, p, c.sourceId, c.in, c.out);
          let info = { removed: 0, pieces: 0 };
          update((cur) => {
            const r = ops.removeSilences(cur, clipId, silences);
            info = r;
            return r.project;
          });
          setTimeout(() => showToast(info.removed > 0.05 ? `${info.removed.toFixed(1)}s de silêncio removidos (${info.pieces} pedaços)` : 'Nenhum silêncio relevante encontrado'));
        } catch (e: any) {
          showToast('Erro: ' + e.message);
        }
      },
      jumpClip: (d: -1 | 1) => {
        if (!project) return;
        const L = layout(project);
        const starts = L.map((x) => x.start + x.transitionIn / 2);
        const target = d > 0 ? starts.find((s) => s > time + 0.01) : [...starts].reverse().find((s) => s < time - 0.01);
        if (target !== undefined) seek(target);
        else seek(d > 0 ? total : 0);
      },
    };
  }, [update, time, selection, project, slug, showToast, seek, total]);

  const addSourceToProject = (id: string) => {
    const k = project?.sources.find((x) => x.id === id)?.kind;
    if (k === 'image') act.addLayer({ kind: 'image', sourceId: id });
    else if (k === 'audio') act.addAudio(id);
    else update((p) => ops.appendSource(p, id));
  };

  const upload = async (files: FileList) => {
    await flush();
    for (const f of Array.from(files)) {
      setUploading(`Enviando ${f.name}…`);
      try {
        const r = await backend.upload(slug, f, (x) => setUploading(`Enviando ${f.name}… ${Math.round(x * 100)}%`));
        replaceFromServer(r.project);
      } catch (e: any) {
        showToast(`Erro no upload: ${e.message}`);
      }
    }
    setUploading(null);
  };

  // ---------- atalhos ----------
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable]')) return;
      const a = actRef.current;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && k === 'y') { e.preventDefault(); redo(); return; }
      if (mod && k === 'b') { e.preventDefault(); a.split(); return; }
      if (mod && k === 's') { e.preventDefault(); flush(); return; }
      if (mod) return;
      if (k === ' ') { e.preventDefault(); setPlaying((x) => !x); }
      else if (k === 's') a.split();
      else if (k === 'q' || k === '[') a.trimStart();
      else if (k === 'w' || k === ']') a.trimEnd();
      else if (k === 'delete' || k === 'backspace') a.remove();
      else if (k === 'n') { e.preventDefault(); a.note(); }
      else if (k === 't') a.addText();
      else if (k === 'arrowleft') { e.preventDefault(); seek(e.shiftKey ? time - 1 : Math.round(time * fps - 1) / fps); }
      else if (k === 'arrowright') { e.preventDefault(); seek(Math.min(total, e.shiftKey ? time + 1 : Math.round(time * fps + 1) / fps)); }
      else if (k === 'arrowup') { e.preventDefault(); a.jumpClip(-1); }
      else if (k === 'arrowdown') { e.preventDefault(); a.jumpClip(1); }
      else if (k === 'home') seek(0);
      else if (k === 'end') seek(total);
      else if (k === '+' || k === '=') setPps((x) => Math.min(400, x * 1.25));
      else if (k === '-') setPps((x) => Math.max(5, x / 1.25));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, flush, seek, time, fps, total]);

  // salva antes de fechar a aba
  useEffect(() => {
    const h = () => { flush(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [flush]);

  if (!project) return <div className="loading">Carregando…</div>;

  const selClip = selection?.kind === 'clip' ? project.clips.find((c) => c.id === selection.id) : undefined;
  const openNotes = project.notes.filter((n) => n.status === 'open').length;

  return (
    <div className="editor">
      <header className="topbar">
        <span className="brand" title="IA Moviemate"><img src={logo} alt="GC" /><b>IA Moviemate</b></span>
        <button className="ghost" onClick={async () => { await flush(); onExit(); }}><Icon.back /> Projetos</button>
        <strong className="title">{project.name}</strong>
        <span className={`save ${saveState}`}>
          {saveState === 'saved' ? 'Salvo' : saveState === 'saving' ? 'Salvando…' : saveState === 'dirty' ? 'Alterado' : 'Erro ao salvar'}
        </span>
        <span className="spacer" />
        <code className="slug" title="Diga ao Claude o nome do projeto">{slug}</code>
      </header>

      <main className="center">
        <Preview slug={slug} project={project} time={time} playing={playing} onTime={setTime} onEnd={() => setPlaying(false)} previewVolume={pvMuted ? 0 : pvVol} onStageWidth={setStageW} />
        <PlayerBar
          time={time} total={total} fps={fps} playing={playing} volume={pvVol} muted={pvMuted} stageW={stageW}
          onToggle={() => setPlaying((x) => !x)} onSeek={seek}
          onVolume={(v) => { setPvVol(v); setPvMuted(v === 0); }} onMute={() => { setPvMuted((m) => !m); if (pvVol === 0) setPvVol(1); }}
        />
      </main>

      <aside className="right">
        <nav className="tabs" role="tablist">
          {TABS.map((t) => {
            const I = Icon[t.icon] as (p: { size?: number }) => JSX.Element;
            return (
              <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} title={t.label} onClick={() => setTab(t.id)}>
                <I size={15} />
                <span className="tab-label">{t.label}</span>
                {t.id === 'notes' && openNotes ? <span className="badge">{openNotes}</span> : null}
              </button>
            );
          })}
        </nav>
        {tab === 'project' && <ProjectInfoPanel project={project} update={update} />}
        {tab === 'media' && <MediaPanel slug={slug} project={project} update={update} onAddSource={(id) => addSourceToProject(id)} onUpload={upload} uploading={uploading} />}
        {tab === 'props' && <Inspector project={project} selection={selection} time={time} update={update} actions={act} onSeek={seek} />}
        {tab === 'notes' && <NotesPanel project={project} time={time} selection={selection} update={update} onSeek={seek} composeSignal={compose} />}
        {tab === 'export' && <ExportPanel slug={slug} flush={flush} name={project.name} time={time} total={total} />}
      </aside>

      <section className="bottom">
        <div className="toolbar">
          <button className="play" onClick={() => setPlaying((x) => !x)} title="Espaço">{playing ? <Icon.pause size={18} /> : <Icon.play size={18} />}</button>
          <span className="clock">{fmtTime(time, true)} / {fmtTime(total, true)}</span>
          <span className="sep" />
          <button onClick={act.split} title="S ou Ctrl+B"><Icon.cut /> Cortar</button>
          <button onClick={act.trimStart} title="Aparar início (Q)"><Icon.trimStart /><span className="lbl"> Aparar início</span></button>
          <button onClick={act.trimEnd} title="Aparar fim (W)"><Icon.trimEnd /><span className="lbl"> Aparar fim</span></button>
          <button onClick={act.remove} disabled={!selection} title="Excluir (Delete)"><Icon.trash /><span className="lbl"> Excluir</span></button>
          <button onClick={() => selClip && act.rename(selClip.id)} disabled={!selClip} title="Nomear (duplo clique no trecho)"><Icon.rename /><span className="lbl"> Nomear</span></button>
          <span className="tr-pick"><TransitionIcon type={selClip?.transition?.type ?? 'cut'} size={18} />
          <select
            className="tr-select"
            value={selClip?.transition?.type ?? 'cut'}
            disabled={!selClip || project.clips[0]?.id === selClip.id}
            onChange={(e) => act.setTransition(e.target.value as TransitionType)}
            title="Transição na entrada do trecho selecionado"
          >
            {TRANSITIONS.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
          </select></span>
          <button onClick={() => selClip && act.removeSilences(selClip.id)} disabled={!selClip} title="Tirar silêncios do trecho"><Icon.silence /> Silêncios</button>
          <span className="sep" />
          <button onClick={act.addText} title="Texto simples (T)"><Icon.text /> Texto</button>
          <AddLayerButton project={project} onAdd={act.addLayer} />
          <button onClick={act.note} title="N"><Icon.note /> Observação</button>
          <span className="sep" />
          <button onClick={undo} title="Ctrl+Z (desfazer)"><Icon.undo /></button>
          <button onClick={redo} title="Ctrl+Shift+Z (refazer)"><Icon.redo /></button>
          <span className="spacer" />
          <label className="zoom"><Icon.zoom /><input type="range" min={5} max={400} value={pps} onChange={(e) => setPps(Number(e.target.value))} /></label>
        </div>
        <Timeline
          project={project}
          time={time}
          pps={pps}
          selection={selection}
          onSeek={seek}
          onSelect={(s) => { setSelection(s); if (s) setTab(s.kind === 'note' ? 'notes' : 'props'); }}
          onRename={act.rename}
          onCheckpoint={checkpoint}
          onSetTransition={(id, type) => update((p) => ops.updateClip(p, id, { transition: type === 'cut' ? undefined : { type, duration: p.clips.find((c) => c.id === id)?.transition?.duration ?? 0.4 } }))}
          onLiveChange={act.live}
        />
      </section>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
