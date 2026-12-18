// Palco das camadas: desenha no quadro real (ex.: 1080 × 1920) e reduz para o tamanho da prévia.
// É o mesmo componente que o render usa, quadro a quadro, para gerar o MP4.
import { useEffect, useRef } from 'react';
import type { Project, Layer, VideoLayer } from '../../shared/types';
import { clamp, Easing, layerStyle } from './anim';
import { componentDef } from './components';
import './gcm.css';

interface Props {
  project: Project;
  time: number;
  /** largura em px na tela; o quadro é reduzido para caber */
  displayWidth: number;
  mediaUrl: (file: string) => string;
  logo?: string;
  /** a prévia está tocando (camadas de vídeo tocam junto; senão ficam no quadro do cursor) */
  playing?: boolean;
  /** volume só da prévia (0..1); não altera o projeto */
  previewVolume?: number;
  /** camada selecionada (contorno na prévia) */
  selectedId?: string;
  onPick?: (id: string) => void;
}

export function activeLayers(project: Project, time: number) {
  return (project.layers ?? [])
    .filter((l) => !l.hidden && time >= l.start && time < l.end)
    .sort((a, b) => a.track - b.track);
}

export function LayerStage({ project, time, displayWidth, mediaUrl, logo, selectedId, onPick, playing, previewVolume }: Props) {
  const { width: W, height: H } = project.format;
  const scale = displayWidth / W;
  const layers = activeLayers(project, time);
  if (!layers.length) return null;
  return (
    <div className="gcm-root" style={{ width: W, height: H, transform: `scale(${scale})` }}>
      {layers.map((l) => {
        const st = layerStyle(l, time);
        if (!st) return null;
        return (
          <div
            key={l.id}
            className={`gcm-layer ${selectedId === l.id ? 'is-selected' : ''}`}
            style={st}
            data-layer={l.id}
            onPointerDown={onPick ? (e) => { e.stopPropagation(); onPick(l.id); } : undefined}
          >
            <LayerBody layer={l} t={time - l.start} project={project} mediaUrl={mediaUrl} logo={logo} playing={!!playing} pv={previewVolume ?? 1} />
          </div>
        );
      })}
    </div>
  );
}

function LayerBody({ layer, t, project, mediaUrl, logo, playing, pv }: { layer: Layer; t: number; project: Project; mediaUrl: (f: string) => string; logo?: string; playing: boolean; pv: number }) {
  const len = layer.end - layer.start;
  if (layer.kind === 'component') {
    const def = componentDef(layer.component);
    if (!def) return <div className="gcm-text" style={{ transform: 'translate(-50%,-50%)', fontSize: 40, color: '#f87171' }}>Componente "{layer.component}" não existe</div>;
    return <>{def.render({ t, len, p: { ...def.defaults, ...layer.props }, logo })}</>;
  }
  if (layer.kind === 'image') {
    const src = project.sources.find((s) => s.id === layer.sourceId);
    if (!src) return null;
    return <img className="gcm-img" src={mediaUrl(src.file)} alt="" style={{ width: layer.width, transform: 'translate(-50%, -50%)', borderRadius: layer.radius ?? 0 }} />;
  }
  if (layer.kind === 'video') return <VideoBody layer={layer} t={t} project={project} mediaUrl={mediaUrl} playing={playing} pv={pv} />;
  // texto
  const style: React.CSSProperties = {
    transform: 'translate(-50%, -50%)',
    fontSize: layer.size,
    fontWeight: layer.weight,
    color: layer.color,
    textAlign: layer.align,
    width: layer.width ?? 920,
    fontFamily: layer.font === 'mono' ? 'var(--font-mono)' : 'var(--font-sans)',
    letterSpacing: layer.font === 'mono' ? '0.04em' : layer.size >= 70 ? '-0.03em' : '-0.01em',
    lineHeight: 1.12,
  };
  const inner = layer.byWord
    ? layer.text.split(/(\s+)/).map((w, i) => {
        if (/^\s+$/.test(w)) return <span key={i}>{w.includes('\n') ? '\n' : ' '}</span>;
        const k = Math.floor(i / 2);
        const p = Easing.gc(clamp((t - k * 0.08) / 0.4));
        return <span key={i} className="w" style={{ opacity: clamp(p * 1.4), transform: `translateY(${40 * (1 - p)}px)` }}>{w}</span>;
      })
    : layer.text;
  return (
    <div className="gcm-text" style={style}>
      {layer.background ? (
        <span style={{ background: layer.background, padding: '0.08em 0.3em', borderRadius: 14, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }}>{inner}</span>
      ) : (
        <span style={{ textShadow: '0 4px 24px rgba(0,0,0,.55)' }}>{inner}</span>
      )}
    </div>
  );
}

/** vídeo como camada: <video> sincronizado com o cursor (seek ao pular, corrige se desviar mais de 0,1 s) */
function VideoBody({ layer, t, project, mediaUrl, playing, pv }: { layer: VideoLayer; t: number; project: Project; mediaUrl: (f: string) => string; playing: boolean; pv: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const src = project.sources.find((s) => s.id === layer.sourceId);
  useEffect(() => {
    const v = ref.current;
    if (!v || !src) return;
    const dur = v.duration && isFinite(v.duration) ? v.duration : src.duration;
    const local = layer.in + (layer.loop && dur > 0 ? t % Math.max(0.1, dur - layer.in) : t);
    const want = Math.min(local, Math.max(0, dur - 0.04));
    v.muted = layer.mute !== false;
    v.volume = Math.min(1, Math.max(0, (layer.volume ?? 1) * pv));
    v.loop = !!layer.loop;
    if (Math.abs(v.currentTime - want) > (playing ? 0.1 : 0.02)) v.currentTime = want;
    if (playing && v.paused) v.play().catch(() => {});
    if (!playing && !v.paused) v.pause();
  });
  if (!src) return null;
  return (
    <video
      ref={ref}
      className="gcm-vid"
      data-vlayer={layer.id}
      src={mediaUrl(src.file)}
      muted
      playsInline
      preload="auto"
      style={{ width: layer.width ?? project.format.width, transform: 'translate(-50%, -50%)' }}
    />
  );
}
