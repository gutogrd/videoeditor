import { TRANSITIONS } from '../shared/types';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../shared/types';
import { layout, locate, totalDuration } from '../shared/timeline';
import { backend } from './backend';
import { LayerStage } from './motion/Layers';
import logoFull from './assets/logo-gc-full.png';

/** quanto antes (s) da troca de trecho a próxima fonte já fica pronta por baixo */
const PRELOAD_AHEAD = 1.5;

interface Props {
  slug: string;
  project: Project;
  time: number;
  playing: boolean;
  onTime: (t: number) => void;
  onEnd: () => void;
  /** volume só da prévia (0..1) */
  previewVolume?: number;
  /** largura atual do quadro, para a barra de controles acompanhar */
  onStageWidth?: (w: number) => void;
}

/**
 * Tocador da timeline: um <video> por fonte, mostrando só o do trecho atual.
 * O relógio é próprio (requestAnimationFrame) e os vídeos são corrigidos quando se afastam dele.
 * As transições aparecem de forma aproximada (escurecendo); o render final usa as transições reais.
 */
export function Preview({ slug, project, time, playing, onTime, onEnd, previewVolume = 1, onStageWidth }: Props) {
  const pv = Math.min(1, Math.max(0, previewVolume));
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const stageRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 270, h: 480 });
  const placed = useMemo(() => layout(project), [project]);
  const total = useMemo(() => totalDuration(project), [project]);
  // faixas de áudio: um <audio> por faixa, ligado ao WebAudio (ganho > 1, fades e duck por tempo)
  const audios = useRef(new Map<string, HTMLAudioElement>());
  const wa = useRef<{ ctx: AudioContext; gains: Map<string, GainNode>; wired: WeakSet<HTMLAudioElement> } | null>(null);
  // imagens das camadas: carregadas e decodificadas ao abrir (e quando as fontes mudam); a referência no cache evita que sejam descartadas
  const imgCache = useRef(new Map<string, HTMLImageElement>());
  const [loadingMedia, setLoadingMedia] = useState(() => project.sources.some((s) => s.kind === 'image'));
  const imageKey = project.sources.filter((s) => s.kind === 'image').map((s) => `${s.id}|${s.file}`).join(',');
  useEffect(() => {
    const imgs = project.sources.filter((s) => s.kind === 'image');
    const live = new Set(imgs.map((s) => `${s.id}|${s.file}`));
    imgCache.current.forEach((_, k) => !live.has(k) && imgCache.current.delete(k));
    if (!imgs.length) {
      setLoadingMedia(false);
      return;
    }
    let alive = true;
    setLoadingMedia(true);
    Promise.all(
      imgs.map(async (s) => {
        const k = `${s.id}|${s.file}`;
        let im = imgCache.current.get(k);
        if (!im) {
          im = new Image();
          im.src = backend.mediaUrl(slug, s.file);
          imgCache.current.set(k, im);
        }
        await im.decode().catch(() => {});
      }),
    ).then(() => alive && setLoadingMedia(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKey, slug]);

  const clock = useRef({ t: time, last: 0 });
  const timeRef = useRef(time);
  const syncRef = useRef<(t: number, p: boolean) => void>(() => {});
  timeRef.current = time;

  const { width: W, height: H } = project.format;

  // ajusta o palco à proporção do formato
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const bw = el.clientWidth - 16;
      const bh = el.clientHeight - 16;
      const s = Math.min(bw / W, bh / H);
      setStage({ w: Math.max(50, W * s), h: Math.max(50, H * s) });
      onStageWidth?.(Math.max(50, W * s));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  const at = locate(placed, time);
  const activeSource = at?.placed.clip.sourceId;
  // só as fontes que estão em trechos ganham um <video> (dezenas de players fazem o Chrome suspender e a prévia engasgar)
  const clipSourceIds = useMemo(() => new Set(project.clips.map((c) => c.sourceId)), [project.clips]);
  const clipSources = project.sources.filter((s) => s.kind !== 'audio' && s.kind !== 'image' && clipSourceIds.has(s.id));
  // fontes dos trechos que entram nos próximos ~1,5 s: ficam prontas por baixo (visíveis para o Chrome, mas com opacity 0), já no ponto de entrada
  const upcomingAt = (t: number, activeId: string | undefined) => {
    const out = new Map<string, number>();
    for (const p of placed) {
      const switchAt = p.start + p.transitionIn / 2;
      if (switchAt > t && switchAt <= t + PRELOAD_AHEAD && p.clip.sourceId !== activeId && !out.has(p.clip.sourceId)) out.set(p.clip.sourceId, p.clip.in);
    }
    return out;
  };
  const upcoming = upcomingAt(time, activeSource);

  const ensureAudioGraph = () => {
    if (!wa.current) {
      const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
      wa.current = { ctx: new Ctx(), gains: new Map(), wired: new WeakSet() };
    }
    const g = wa.current;
    if (g.ctx.state === 'suspended') void g.ctx.resume();
    audios.current.forEach((el, id) => {
      if (g.wired.has(el)) return;
      g.wired.add(el);
      el.volume = 1; // o volume passa a ser só do GainNode
      const gain = g.ctx.createGain();
      g.ctx.createMediaElementSource(el).connect(gain).connect(g.ctx.destination);
      g.gains.set(id, gain);
    });
    return g;
  };

  // sincroniza música e efeitos com o cursor: início/corte, volume, fades e duck (×0,3 quando há fala no trecho de vídeo)
  const syncAudio = (t: number, isPlaying: boolean) => {
    const tracks = project.audio ?? [];
    if (!tracks.length) return;
    const g = isPlaying ? ensureAudioGraph() : wa.current;
    const cur = locate(placed, t);
    const csrc = cur && project.sources.find((x) => x.id === cur.placed.clip.sourceId);
    const voice = !!csrc && csrc.hasAudio && !(csrc.silences ?? []).some((x) => cur!.sourceTime >= x.start && cur!.sourceTime <= x.end);
    for (const a of tracks) {
      const el = audios.current.get(a.id);
      if (!el) continue;
      const len = a.out - a.in;
      if (t < a.start || t >= a.start + len) {
        if (!el.paused) el.pause();
        continue;
      }
      const want = a.in + (t - a.start);
      let vol = a.volume * pv;
      if (a.fadeIn) vol *= Math.min(1, (t - a.start) / a.fadeIn);
      if (a.fadeOut) vol *= Math.min(1, (a.start + len - t) / a.fadeOut);
      if (a.duck && voice) vol *= 0.3;
      const gain = g?.gains.get(a.id);
      if (gain && g) {
        // com o WebAudio ligado o volume é só do GainNode; o elemento fica em 1 (senão uma faixa parada no início de um fadeIn ficaria muda)
        el.volume = 1;
        gain.gain.setTargetAtTime(vol, g.ctx.currentTime, 0.04);
        el.dataset.gain = vol.toFixed(3);
      } else el.volume = Math.min(1, Math.max(0, vol));
      if (Math.abs(el.currentTime - want) > (isPlaying ? 0.15 : 0.03)) el.currentTime = want;
      if (isPlaying && el.paused) el.play().catch(() => {});
      if (!isPlaying && !el.paused) el.pause();
    }
  };

  // sincroniza os vídeos com o tempo atual
  const sync = (t: number, isPlaying: boolean) => {
    syncAudio(t, isPlaying);
    const cur = locate(placed, t);
    const next = upcomingAt(t, cur?.placed.clip.sourceId);
    videos.current.forEach((v, sid) => {
      if (!cur || sid !== cur.placed.clip.sourceId) {
        if (!v.paused) v.pause();
        const pre = next.get(sid);
        if (pre !== undefined && Math.abs(v.currentTime - pre) > 0.05) v.currentTime = pre;
        return;
      }
      v.volume = Math.min(1, Math.max(0, (cur.placed.clip.volume ?? 1) * pv));
      const drift = Math.abs(v.currentTime - cur.sourceTime);
      if (drift > (isPlaying ? 0.3 : 0.02)) v.currentTime = cur.sourceTime;
      if (isPlaying && v.paused) v.play().catch(() => {});
      if (!isPlaying && !v.paused) v.pause();
    });
  };

  syncRef.current = sync;

  // parado: segue o cursor
  useEffect(() => {
    if (!playing) sync(time, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, playing, placed, project.audio, pv]);

  // tocando: relógio próprio
  useEffect(() => {
    if (!playing || loadingMedia) return;
    let raf = 0;
    clock.current = { t: timeRef.current >= total - 0.05 ? 0 : timeRef.current, last: performance.now() };
    const tick = (now: number) => {
      const c = clock.current;
      const dt = (now - c.last) / 1000;
      c.last = now;
      // usa o vídeo ativo como relógio quando está tocando bem; senão o relógio de parede
      const cur = locate(placed, c.t);
      const v = cur && videos.current.get(cur.placed.clip.sourceId);
      if (v && !v.paused && !v.seeking && v.readyState >= 3) {
        const fromVideo = cur.placed.start + (v.currentTime - cur.placed.clip.in);
        c.t = Math.abs(fromVideo - (c.t + dt)) < 0.25 ? fromVideo : c.t + dt;
      } else c.t += dt;
      if (c.t >= total) {
        onTime(total);
        syncRef.current(total, false);
        onEnd();
        return;
      }
      syncRef.current(c.t, true);
      onTime(c.t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      videos.current.forEach((v) => v.pause());
      audios.current.forEach((el) => el.pause());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, placed, total, loadingMedia]);

  // prévia aproximada de cada tipo de transição (o MP4 final usa o xfade do FFmpeg).
  // u vai de 0 a 1 ao longo da transição; o trecho ativo troca no meio (u = 0,5).
  let fx: { type: string; u: number; label: string } | null = null;
  for (let i = 1; i < placed.length; i++) {
    const p = placed[i];
    if (p.transitionIn <= 0) continue;
    if (time >= p.start && time < p.start + p.transitionIn) {
      const type = p.clip.transition?.type ?? 'fade';
      fx = { type, u: (time - p.start) / p.transitionIn, label: TRANSITIONS.find((t) => t.type === type)?.label ?? type };
    }
  }
  const k = fx ? 1 - Math.abs(2 * fx.u - 1) : 0; // 0 nas pontas, 1 no meio
  const vfx: React.CSSProperties = {};
  let overlay: { color: string; opacity: number } | null = null;
  if (fx) {
    const first = fx.u < 0.5;
    const out = fx.u * 2; // 0→1 na primeira metade
    const inn = (1 - fx.u) * 2; // 1→0 na segunda metade
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    switch (fx.type) {
      case 'fadeblack': overlay = { color: '#000', opacity: k }; break;
      case 'fadewhite': overlay = { color: '#fff', opacity: k }; break;
      case 'fade': overlay = { color: '#000', opacity: k * 0.45 }; break;
      case 'slideleft': vfx.translate = first ? `-${pct(out)} 0` : `${pct(inn)} 0`; break;
      case 'slideright': vfx.translate = first ? `${pct(out)} 0` : `-${pct(inn)} 0`; break;
      case 'slideup': vfx.translate = first ? `0 -${pct(out)}` : `0 ${pct(inn)}`; break;
      case 'wipeleft': vfx.clipPath = first ? `inset(0 0 0 ${pct(out)})` : `inset(0 ${pct(inn)} 0 0)`; break;
      case 'circleopen': vfx.clipPath = `circle(${pct(first ? 0.75 * (1 - out) : 0.75 * (1 - inn))} at 50% 50%)`; break;
      case 'zoomin': vfx.scale = String(1 + 0.5 * k); overlay = { color: '#000', opacity: k * 0.35 }; break;
    }
  }

  const scale = stage.w / W;
  const clip = at?.placed.clip;
  // zoom do trecho ativo; com zoomTo, cresce em linha reta do início ao fim do trecho
  let zoomNow = Math.max(1, clip?.zoom ?? 1);
  if (clip && at && clip.zoomTo !== undefined) {
    const span = at.placed.end - at.placed.start;
    const f = span > 0 ? Math.min(1, Math.max(0, (time - at.placed.start) / span)) : 0;
    zoomNow = Math.max(1, zoomNow + (Math.max(1, clip.zoomTo) - zoomNow) * f);
  }
  const texts = project.texts.filter((x) => time >= x.start && time < x.end);

  return (
    <div className="preview-box" ref={boxRef}>
      <div className="stage" ref={stageRef} style={{ width: stage.w, height: stage.h }}>
        {(project.audio ?? []).map((a) => {
          const src = project.sources.find((x) => x.id === a.sourceId);
          return src ? (
            <audio
              key={a.id}
              data-audio={a.id}
              ref={(el) => {
                if (el) audios.current.set(a.id, el);
                else audios.current.delete(a.id);
              }}
              src={backend.mediaUrl(slug, src.file)}
              preload="auto"
            />
          ) : null;
        })}
        {clipSources.map((s) => (
          <video
            key={s.id}
            ref={(el) => {
              if (el) videos.current.set(s.id, el);
              else videos.current.delete(s.id);
            }}
            src={backend.mediaUrl(slug, s.file)}
            preload="auto"
            playsInline
            style={{
              display: s.id === activeSource || upcoming.has(s.id) ? 'block' : 'none',
              ...(s.id !== activeSource && upcoming.has(s.id) ? { opacity: 0, pointerEvents: 'none' as const } : null),
              objectFit: clip?.fit === 'contain' ? 'contain' : 'cover',
              transform: `scale(${zoomNow})`,
              ...(s.id === activeSource ? vfx : null),
            }}
          />
        ))}
        {overlay && <div className="dim" style={{ background: overlay.color, opacity: overlay.opacity }} />}
        <LayerStage project={project} time={time} playing={playing} previewVolume={pv} displayWidth={stage.w} mediaUrl={(f) => backend.mediaUrl(slug, f)} logo={logoFull} />
        {loadingMedia && <div className="media-loading">carregando mídia…</div>}
        {fx && <div className="tr-chip">Transição · {fx.label}</div>}
        {texts.map((x) => (
          <div
            key={x.id}
            className={`overlay-text pos-${x.position}`}
            style={{
              fontSize: x.size * scale,
              color: x.color,
              background: x.background || 'transparent',
              padding: x.background ? `${x.size * 0.2 * scale}px ${x.size * 0.35 * scale}px` : 0,
              WebkitTextStroke: x.background ? undefined : `${Math.max(1, (x.size / 18) * scale)}px rgba(0,0,0,.85)`,
              paintOrder: 'stroke fill',
            }}
          >
            {x.text}
          </div>
        ))}
        {!project.clips.length && <div className="empty-stage">Adicione um vídeo à timeline</div>}
      </div>
    </div>
  );
}
