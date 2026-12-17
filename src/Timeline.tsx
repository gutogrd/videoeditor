import { useEffect, useMemo, useRef, useState } from 'react';
import { TRANSITIONS, type AudioTrack, type Layer, type Project, type TransitionType } from '../shared/types';
import { componentDef } from './motion/components';
import { Icon, TransitionIcon } from './icons';
import { clipLength, fmtTime, layout, round, totalDuration } from '../shared/timeline';

export type Selection = { kind: 'clip' | 'text' | 'note' | 'layer' | 'audio'; id: string } | null;

interface Props {
  project: Project;
  time: number;
  pps: number; // pixels por segundo
  selection: Selection;
  onSeek: (t: number) => void;
  onSelect: (s: Selection) => void;
  onRename: (clipId: string) => void;
  onCheckpoint: () => void;
  onLiveChange: (fn: (p: Project) => Project) => void;
  onSetTransition: (clipId: string, type: TransitionType) => void;
}

// cores de módulo do GC Hub (tag-*), com o teal da marca primeiro
const COLORS = ['#0f766e', '#3b6fd1', '#8355c7', '#4c9a6a', '#c98a2e', '#c14c79', '#0e7490', '#475569'];

export function Timeline({ project, time, pps, selection, onSeek, onSelect, onRename, onCheckpoint, onLiveChange, onSetTransition }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  // menu de transição aberto numa junção: posição na tela (fixa, para não ser cortado pela timeline)
  const [menu, setMenu] = useState<{ clipId: string; left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.target instanceof Element && e.target.closest('.tr-menu, .tr-add, .tr-zone')) return;
      setMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('resize', close);
    };
  }, [menu]);
  const openMenu = (e: React.PointerEvent, clipId: string) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - 228, r.left + r.width / 2 - 110));
    setMenu((m) => (m?.clipId === clipId ? null : { clipId, left, bottom: window.innerHeight - r.top + 8 }));
  };
  const placed = useMemo(() => layout(project), [project]);
  const total = totalDuration(project);
  const width = Math.max(total + 5, 20) * pps;

  const tAt = (clientX: number) => {
    const el = scroller.current!;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft - 12;
    return Math.max(0, Math.min(total, x / pps));
  };

  // arrastar no fundo/régua move o cursor
  const scrub = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.block, .handle, .note-pin, .tr-add, .tr-zone')) return;
    onSeek(tAt(e.clientX));
    const move = (ev: PointerEvent) => onSeek(tAt(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // arrastar as bordas apara o trecho
  const trim = (e: React.PointerEvent, clipId: string, edge: 'in' | 'out') => {
    e.stopPropagation();
    e.preventDefault();
    const clip = project.clips.find((c) => c.id === clipId)!;
    const src = project.sources.find((s) => s.id === clip.sourceId);
    const max = src?.duration ?? clip.out;
    const x0 = e.clientX;
    const orig = { in: clip.in, out: clip.out };
    onCheckpoint();
    onSelect({ kind: 'clip', id: clipId });
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) / pps;
      onLiveChange((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.id !== clipId) return c;
          if (edge === 'in') return { ...c, in: round(Math.min(Math.max(0, orig.in + d), orig.out - 0.1)) };
          return { ...c, out: round(Math.max(Math.min(max, orig.out + d), orig.in + 0.1)) };
        }),
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // arrastar um texto muda início/fim
  const dragText = (e: React.PointerEvent, id: string, mode: 'move' | 'start' | 'end') => {
    e.stopPropagation();
    const t = project.texts.find((x) => x.id === id)!;
    const x0 = e.clientX;
    const orig = { start: t.start, end: t.end };
    onSelect({ kind: 'text', id });
    let moved = false;
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) / pps;
      if (!moved) {
        if (Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        onCheckpoint();
      }
      onLiveChange((p) => ({
        ...p,
        texts: p.texts.map((x) => {
          if (x.id !== id) return x;
          if (mode === 'move') {
            const s = Math.max(0, orig.start + d);
            return { ...x, start: round(s, 2), end: round(s + orig.end - orig.start, 2) };
          }
          if (mode === 'start') return { ...x, start: round(Math.min(Math.max(0, orig.start + d), orig.end - 0.2), 2) };
          return { ...x, end: round(Math.max(orig.end + d, orig.start + 0.2), 2) };
        }),
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!moved) onSeek(orig.start);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // arrastar uma camada: move (e troca de faixa na vertical), ou muda início/fim pelas bordas
  const ROW = 30;
  const AROW = 28;
  const dragLayer = (e: React.PointerEvent, id: string, mode: 'move' | 'start' | 'end') => {
    e.stopPropagation();
    const l = (project.layers ?? []).find((x) => x.id === id)!;
    const x0 = e.clientX, y0 = e.clientY;
    const orig = { start: l.start, end: l.end, track: l.track };
    onSelect({ kind: 'layer', id });
    let moved = false;
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) / pps;
      if (!moved) {
        if (Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 6) return;
        moved = true;
        onCheckpoint();
      }
      onLiveChange((p) => ({
        ...p,
        layers: (p.layers ?? []).map((x) => {
          if (x.id !== id) return x;
          if (mode === 'move') {
            const st = Math.max(0, orig.start + d);
            const track = Math.max(0, orig.track - Math.round((ev.clientY - y0) / ROW));
            return { ...x, start: round(st, 2), end: round(st + orig.end - orig.start, 2), track };
          }
          if (mode === 'start') return { ...x, start: round(Math.min(Math.max(0, orig.start + d), orig.end - 0.1), 2) };
          return { ...x, end: round(Math.max(orig.end + d, orig.start + 0.1), 2) };
        }),
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!moved) onSeek(Math.max(orig.start, Math.min(orig.end - 0.001, tAt(x0))));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  // faixas de áudio: mover (start), aparar bordas (in/out)
  const dragAudio = (e: React.PointerEvent, id: string, mode: 'move' | 'in' | 'out') => {
    e.stopPropagation();
    const a = (project.audio ?? []).find((x) => x.id === id)!;
    const src = project.sources.find((s) => s.id === a.sourceId);
    const max = src?.duration ?? a.out;
    const x0 = e.clientX, y0 = e.clientY;
    const orig = { start: a.start, in: a.in, out: a.out, track: a.track ?? 0 };
    onSelect({ kind: 'audio', id });
    let moved = false;
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) / pps;
      if (!moved) {
        if (Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 6) return;
        moved = true;
        onCheckpoint();
      }
      onLiveChange((p) => ({
        ...p,
        audio: (p.audio ?? []).map((x) => {
          if (x.id !== id) return x;
          if (mode === 'move') return { ...x, start: round(Math.max(0, orig.start + d), 2), track: Math.max(0, Math.min(1, orig.track + Math.round((ev.clientY - y0) / AROW))) };
          if (mode === 'in') {
            // aparar a borda esquerda: o trecho da fonte encurta e a faixa começa mais tarde
            const dd = Math.min(Math.max(-orig.in, -orig.start, d), orig.out - orig.in - 0.1);
            return { ...x, in: round(orig.in + dd), start: round(orig.start + dd, 2) };
          }
          return { ...x, out: round(Math.max(Math.min(max, orig.out + d), orig.in + 0.1)) };
        }),
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!moved) onSeek(Math.max(orig.start, Math.min(orig.start + orig.out - orig.in - 0.001, tAt(x0))));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const audio = project.audio ?? [];
  const audioLabel = (a: AudioTrack) => a.name || project.sources.find((s) => s.id === a.sourceId)?.label || (a.kind === 'music' ? 'música' : 'efeito');
  const layers = project.layers ?? [];
  const nTracks = layers.length ? Math.max(...layers.map((l) => l.track)) + 2 : 1; // sempre uma faixa livre em cima
  const layerLabel = (l: Layer) =>
    l.name || (l.kind === 'component' ? componentDef(l.component)?.label ?? l.component : l.kind === 'text' ? l.text.replace(/\n/g, ' ') : project.sources.find((s) => s.id === l.sourceId)?.label ?? 'imagem');

  // marcas da régua
  const step = pps >= 120 ? 0.5 : pps >= 50 ? 1 : pps >= 20 ? 5 : 10;
  const ticks: number[] = [];
  for (let t = 0; t <= width / pps; t += step) ticks.push(t);

  const sel = (kind: string, id: string) => selection?.kind === kind && selection.id === id;

  return (
    <div className="timeline" ref={scroller} onPointerDown={scrub}>
      <div className="tl-inner" style={{ width: width + 24 }}>
        <div className="ruler">
          {ticks.map((t) => (
            <div key={t} className="tick" style={{ left: 12 + t * pps }}>
              {Number.isInteger(t) && (t % (step < 1 ? 1 : step) === 0) ? fmtTime(t) : ''}
            </div>
          ))}
        </div>

        <div className="track track-layers" style={{ height: nTracks * ROW }}>
          {Array.from({ length: nTracks }, (_, r) => (
            <div key={r} className="layer-row" style={{ top: r * ROW, height: ROW }} />
          ))}
          {!layers.length && <div className="layer-empty">Camadas: use "＋ Camada" para inserir texto animado, imagem ou componente do GC Motion</div>}
          {layers.map((l) => (
            <div
              key={l.id}
              className={`block layer layer-${l.kind} ${sel('layer', l.id) ? 'selected' : ''} ${l.hidden ? 'is-hidden' : ''}`}
              style={{ left: 12 + l.start * pps, width: Math.max(4, (l.end - l.start) * pps), top: (nTracks - 1 - l.track) * ROW + 2, height: ROW - 4 }}
              onPointerDown={(e) => dragLayer(e, l.id, 'move')}
              title={`${layerLabel(l)} · faixa ${l.track + 1}`}
            >
              <div className="handle left" onPointerDown={(e) => dragLayer(e, l.id, 'start')} />
              {l.kind === 'component' ? <Icon.claude size={12} /> : l.kind === 'text' ? <Icon.text size={12} /> : l.kind === 'video' ? <Icon.video size={12} /> : <Icon.image size={12} />}
              <span className="clip-name">{layerLabel(l)}</span>
              {!!l.keyframes?.length && <span className="kf-dots">{l.keyframes.map((k, i) => <i key={i} style={{ left: k.t * pps }} />)}</span>}
              <div className="handle right" onPointerDown={(e) => dragLayer(e, l.id, 'end')} />
            </div>
          ))}
        </div>

        <div className="track track-video" data-label="Vídeo">
          {placed.map((pc, i) => {
            const next = placed[i + 1];
            const left = pc.start + pc.transitionIn / 2;
            const right = pc.end - (next ? next.transitionIn / 2 : 0);
            const c = pc.clip;
            const src = project.sources.find((s) => s.id === c.sourceId);
            return (
              <div
                key={c.id}
                className={`block clip ${sel('clip', c.id) ? 'selected' : ''}`}
                style={{ left: 12 + left * pps, width: Math.max(4, (right - left) * pps), background: c.color ?? COLORS[i % COLORS.length] }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelect({ kind: 'clip', id: c.id });
                  onSeek(Math.max(pc.start, Math.min(pc.end - 0.001, tAt(e.clientX))));
                }}
                onDoubleClick={() => onRename(c.id)}
                title={`${c.name ?? ''}\n${src?.label ?? ''} ${c.in.toFixed(2)}–${c.out.toFixed(2)}s`}
              >
                <div className="handle left" onPointerDown={(e) => trim(e, c.id, 'in')} />
                <span className="clip-name">{c.name || src?.label || 'trecho'}</span>
                <span className="clip-dur">{clipLength(c).toFixed(1)}s</span>
                <div className="handle right" onPointerDown={(e) => trim(e, c.id, 'out')} />
              </div>
            );
          })}
          {placed.map((pc) => {
            if (pc.index === 0 || pc.transitionIn > 0) return null;
            const c = pc.clip;
            return (
              <div
                key={`cut-${c.id}`}
                className={`tr-add ${menu?.clipId === c.id ? 'open' : ''}`}
                style={{ left: 12 + pc.start * pps }}
                onPointerDown={(e) => openMenu(e, c.id)}
                title="Corte seco. Clique para adicionar uma transição"
              >
                <span className="tr-add-btn"><Icon.plus size={12} /></span>
              </div>
            );
          })}
          {placed.map((pc) => {
            if (pc.transitionIn <= 0) return null;
            const c = pc.clip;
            const info = TRANSITIONS.find((t) => t.type === c.transition?.type);
            const label = `${info?.label ?? c.transition?.type} · ${pc.transitionIn.toFixed(1).replace('.', ',')}s`;
            return (
              <div
                key={`tr-${c.id}`}
                className={`tr-zone ${sel('clip', c.id) ? 'selected' : ''}`}
                style={{ left: 12 + pc.start * pps, width: Math.max(2, pc.transitionIn * pps) }}
                onPointerDown={(e) => {
                  onSelect({ kind: 'clip', id: c.id });
                  onSeek(pc.start);
                  openMenu(e, c.id);
                }}
                title={`Transição: ${label}\n(clique para trocar ou remover)`}
              >
                <span className="tr-icon">{c.transition && <TransitionIcon type={c.transition.type} size={14} />}</span>
                <span className="tr-label">{label}</span>
              </div>
            );
          })}
        </div>

        <div className="track track-text" data-label="Texto">
          {project.texts.map((x) => (
            <div
              key={x.id}
              className={`block text ${sel('text', x.id) ? 'selected' : ''}`}
              style={{ left: 12 + x.start * pps, width: Math.max(4, (x.end - x.start) * pps) }}
              onPointerDown={(e) => dragText(e, x.id, 'move')}
              title={x.text}
            >
              <div className="handle left" onPointerDown={(e) => dragText(e, x.id, 'start')} />
              <span className="clip-name">T · {x.text.replace(/\n/g, ' ')}</span>
              <div className="handle right" onPointerDown={(e) => dragText(e, x.id, 'end')} />
            </div>
          ))}
        </div>

        {audio.length > 0 && (
          <div className="track track-audio" style={{ height: 2 * AROW }}>
            {[0, 1].map((r) => <div key={r} className="layer-row" style={{ top: r * AROW, height: AROW }} />)}
            {audio.map((a) => (
              <div
                key={a.id}
                className={`block audio audio-${a.kind} ${sel('audio', a.id) ? 'selected' : ''}`}
                style={{ left: 12 + a.start * pps, width: Math.max(4, (a.out - a.in) * pps), top: (a.track ?? 0) * AROW + 2, height: AROW - 4 }}
                onPointerDown={(e) => dragAudio(e, a.id, 'move')}
                title={`${audioLabel(a)} · ${a.kind === 'music' ? 'música' : 'efeito'} · pista ${(a.track ?? 0) + 1}\nvolume ${Math.round(a.volume * 100)}%${a.duck ? ' · duck' : ''}`}
              >
                <div className="handle left" onPointerDown={(e) => dragAudio(e, a.id, 'in')} />
                {a.kind === 'music' ? <Icon.music size={12} /> : <Icon.sfx size={12} />}
                <span className="clip-name">{audioLabel(a)}</span>
                <div className="handle right" onPointerDown={(e) => dragAudio(e, a.id, 'out')} />
              </div>
            ))}
          </div>
        )}

        <div className="track track-notes" data-label="Obs.">
          {project.notes.map((n) => (
            <div
              key={n.id}
              className={`note-pin ${n.status} ${n.author} ${sel('note', n.id) ? 'selected' : ''}`}
              style={{
                left: 12 + n.time * pps,
                width: n.end !== undefined ? Math.max(14, (n.end - n.time) * pps) : undefined,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelect({ kind: 'note', id: n.id });
                onSeek(n.time);
              }}
              title={`${n.author === 'claude' ? 'Claude' : 'Você'}: ${n.text}${n.reply ? `\n↳ ${n.reply}` : ''}`}
            >
              {n.author === 'claude' ? <Icon.claude size={12} /> : <Icon.note size={12} />}
            </div>
          ))}
        </div>

        {menu && (() => {
          const clip = project.clips.find((x) => x.id === menu.clipId);
          if (!clip) return null;
          const cur = clip.transition?.type ?? 'cut';
          return (
            <div className="tr-menu" style={{ left: menu.left, bottom: menu.bottom }} onPointerDown={(e) => e.stopPropagation()}>
              <div className="tr-menu-head">Transição na entrada de <b>{clip.name || 'trecho'}</b></div>
              {TRANSITIONS.map((t) => (
                <button
                  key={t.type}
                  className={t.type === cur ? 'on' : ''}
                  onClick={() => { onSetTransition(clip.id, t.type); setMenu(null); }}
                >
                  <TransitionIcon type={t.type} size={18} />
                  <span>{t.type === 'cut' ? 'Sem transição (corte seco)' : t.label}</span>
                  {t.type === cur && <Icon.check size={14} />}
                </button>
              ))}
            </div>
          );
        })()}

        <div className="playhead" style={{ left: 12 + time * pps }} />
      </div>
    </div>
  );
}
