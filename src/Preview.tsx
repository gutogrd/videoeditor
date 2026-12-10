import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../shared/types';
import { layout, locate, totalDuration } from '../shared/timeline';
import { backend } from './backend';

interface Props {
  slug: string;
  project: Project;
  time: number;
  playing: boolean;
  onTime: (t: number) => void;
  onEnd: () => void;
}

/**
 * Tocador da timeline: um <video> por fonte, mostrando só o do trecho atual.
 * O relógio é próprio (requestAnimationFrame) e os vídeos são corrigidos quando se afastam dele.
 * As transições aparecem de forma aproximada (escurecendo); o render final usa as transições reais.
 */
export function Preview({ slug, project, time, playing, onTime, onEnd }: Props) {
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const stageRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 270, h: 480 });
  const placed = useMemo(() => layout(project), [project]);
  const total = useMemo(() => totalDuration(project), [project]);
  const clock = useRef({ t: time, last: 0 });
  const timeRef = useRef(time);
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
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  const at = locate(placed, time);
  const activeSource = at?.placed.clip.sourceId;

  // sincroniza os vídeos com o tempo atual
  const sync = (t: number, isPlaying: boolean) => {
    const cur = locate(placed, t);
    videos.current.forEach((v, sid) => {
      if (!cur || sid !== cur.placed.clip.sourceId) {
        if (!v.paused) v.pause();
        return;
      }
      v.volume = Math.min(1, Math.max(0, cur.placed.clip.volume ?? 1));
      const drift = Math.abs(v.currentTime - cur.sourceTime);
      if (drift > (isPlaying ? 0.3 : 0.02)) v.currentTime = cur.sourceTime;
      if (isPlaying && v.paused) v.play().catch(() => {});
      if (!isPlaying && !v.paused) v.pause();
    });
  };

  // parado: segue o cursor
  useEffect(() => {
    if (!playing) sync(time, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, playing, placed]);

  // tocando: relógio próprio
  useEffect(() => {
    if (!playing) return;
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
        sync(total, false);
        onEnd();
        return;
      }
      sync(c.t, true);
      onTime(c.t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      videos.current.forEach((v) => v.pause());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, placed, total]);

  // escurecimento aproximado nas transições
  let dim = 0;
  for (let i = 1; i < placed.length; i++) {
    const p = placed[i];
    if (p.transitionIn <= 0) continue;
    const mid = p.start + p.transitionIn / 2;
    const half = p.transitionIn / 2;
    const d = Math.abs(time - mid);
    if (d < half) dim = Math.max(dim, 1 - d / half);
  }

  const scale = stage.w / W;
  const clip = at?.placed.clip;
  const texts = project.texts.filter((x) => time >= x.start && time < x.end);

  return (
    <div className="preview-box" ref={boxRef}>
      <div className="stage" ref={stageRef} style={{ width: stage.w, height: stage.h }}>
        {project.sources.map((s) => (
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
              display: s.id === activeSource ? 'block' : 'none',
              objectFit: clip?.fit === 'contain' ? 'contain' : 'cover',
              transform: `scale(${Math.max(1, clip?.zoom ?? 1)})`,
            }}
          />
        ))}
        {dim > 0 && <div className="dim" style={{ opacity: dim * 0.85 }} />}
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
