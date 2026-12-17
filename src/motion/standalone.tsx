// Página que o render abre no Chromium (sem interface): desenha as camadas num quadro transparente
// do tamanho do vídeo, um tempo por vez, como o renderizador do Remotion.
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { Project } from '../../shared/types';
import { activeLayers, LayerStage } from './Layers';
import logo from '../assets/logo-gc-full.png';
import './fonts.css';

declare global {
  interface Window {
    __setup: (project: Project, mediaBase: string) => Promise<void>;
    __frame: (t: number) => Promise<number>;
  }
}

const el = document.getElementById('root')!;
const root = createRoot(el);
let project: Project;
let base = '';

window.__setup = async (p, mediaBase) => {
  // camadas de vídeo são sobrepostas pelo FFmpeg, não pelo navegador
  project = { ...p, layers: (p.layers ?? []).filter((l) => l.kind !== 'video') };
  base = mediaBase.replace(/\/?$/, '/');
  el.style.width = `${p.format.width}px`;
  el.style.height = `${p.format.height}px`;
  // carrega as fontes antes do primeiro quadro
  await Promise.all(
    ['400', '500', '600', '700', '800'].map((w) => document.fonts.load(`${w} 40px "Plus Jakarta Sans"`)).concat([
      document.fonts.load('500 30px "IBM Plex Mono"'),
      document.fonts.load('600 30px "IBM Plex Mono"'),
      document.fonts.load('700 40px "Montserrat"'),
      document.fonts.load('italic 400 40px "Montserrat"'),
    ]),
  );
};

window.__frame = async (t) => {
  flushSync(() => {
    root.render(<LayerStage project={project} time={t} displayWidth={project.format.width} mediaUrl={(f) => base + f} logo={logo} />);
  });
  const imgs = Array.from(el.querySelectorAll('img'));
  await Promise.all(imgs.map((i) => (i.complete ? i.decode().catch(() => {}) : new Promise((r) => { i.onload = i.onerror = () => r(null); }))));
  await document.fonts.ready;
  return activeLayers(project, t).length;
};
