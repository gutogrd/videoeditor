// Formato do projeto (projects/<slug>/project.json).
// Este arquivo é o contrato entre a interface e o Claude: os dois leem e escrevem nele.
// Todos os tempos estão em segundos.

export type TransitionType =
  | 'cut' // corte seco (padrão)
  | 'fade' // dissolve (crossfade)
  | 'fadeblack' // passa pelo preto
  | 'fadewhite' // passa pelo branco (flash)
  | 'slideleft'
  | 'slideright'
  | 'slideup'
  | 'wipeleft'
  | 'circleopen'
  | 'zoomin';

export const TRANSITIONS: { type: TransitionType; label: string }[] = [
  { type: 'cut', label: 'Corte seco' },
  { type: 'fade', label: 'Dissolver' },
  { type: 'fadeblack', label: 'Preto' },
  { type: 'fadewhite', label: 'Flash branco' },
  { type: 'slideleft', label: 'Deslizar ←' },
  { type: 'slideright', label: 'Deslizar →' },
  { type: 'slideup', label: 'Deslizar ↑' },
  { type: 'wipeleft', label: 'Cortina' },
  { type: 'circleopen', label: 'Círculo' },
  { type: 'zoomin', label: 'Zoom' },
];

export interface Transition {
  type: TransitionType;
  /** duração da transição; sobrepõe o fim do trecho anterior com o início deste */
  duration: number;
}

export interface Source {
  id: string;
  /** caminho relativo à pasta do projeto, ex.: "media/take1.mp4" */
  file: string;
  label: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  /** silêncios detectados na fonte (preenchido ao importar; usado por "Tirar silêncios") */
  silences?: { start: number; end: number }[];
  /** imagem (png/jpg/webp/svg) para usar em camadas; sem isso = vídeo */
  /** audio (mp3/wav/m4a/aac/ogg) para as faixas de áudio; sem isso = vídeo */
  kind?: 'video' | 'image' | 'audio';
  /** vídeo com canal alfa (webm VP9 com alfa, MOV ProRes 4444/qtrle…); detectado no upload */
  hasAlpha?: boolean;
}

export interface Clip {
  id: string;
  sourceId: string;
  /** ponto de entrada no arquivo de origem */
  in: number;
  /** ponto de saída no arquivo de origem */
  out: number;
  /** nome do trecho, ex.: "Gancho A", "CTA" */
  name?: string;
  /** transição na ENTRADA deste trecho (entre o anterior e este) */
  transition?: Transition;
  /** cover = preenche o quadro cortando as sobras; contain = mostra tudo com faixas */
  fit?: 'cover' | 'contain';
  /** 0 = mudo, 1 = original, 2 = dobro */
  volume?: number;
  /** zoom extra sobre o enquadramento (1 = sem zoom) */
  zoom?: number;
  /** zoom progressivo: com zoomTo, o zoom vai de `zoom` (início do trecho) até `zoomTo` (fim), em linha reta */
  zoomTo?: number;
  /** cor do trecho na timeline (só visual) */
  color?: string;
}

/** faixa de áudio por cima do vídeo: música ou efeito sonoro */
export interface AudioTrack {
  id: string;
  kind: 'music' | 'sfx';
  /** fonte com kind "audio" */
  sourceId: string;
  /** onde a faixa começa na timeline */
  start: number;
  /** trecho usado do arquivo de origem */
  in: number;
  out: number;
  /** 0 a 2 (1 = original) */
  volume: number;
  fadeIn?: number;
  fadeOut?: number;
  /** abaixa a faixa enquanto há fala nos trechos de vídeo (compressor com a voz como chave) */
  duck?: boolean;
  name?: string;
  /** pista: 0 ou 1 */
  track?: number;
}

export interface TextOverlay {
  id: string;
  text: string;
  /** tempo na timeline (não no arquivo de origem) */
  start: number;
  end: number;
  position: 'top' | 'center' | 'bottom';
  /** tamanho da fonte em px, considerando a largura final do vídeo */
  size: number;
  color: string;
  /** fundo atrás do texto; vazio = sem fundo */
  background?: string;
}

/* ---------------- Camadas (estilo Remotion) ---------------- */

/** animações de entrada e saída de uma camada */
export type LayerAnim = 'none' | 'fade' | 'rise' | 'drop' | 'left' | 'right' | 'pop' | 'spring' | 'blur';
export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'gc' | 'spring';

/** valores animáveis de uma camada; x/y em px no quadro final (0,0 = centro) */
export interface LayerTransform {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  rotation: number;
}

export interface Keyframe extends Partial<LayerTransform> {
  /** segundos desde o início da camada */
  t: number;
  /** curva até o PRÓXIMO keyframe */
  ease?: Ease;
}

export interface LayerBase {
  id: string;
  name?: string;
  /** faixa: 0 = mais embaixo; faixas maiores ficam por cima */
  track: number;
  /** tempo na timeline */
  start: number;
  end: number;
  transform?: Partial<LayerTransform>;
  enter?: { anim: LayerAnim; duration: number };
  exit?: { anim: LayerAnim; duration: number };
  /** quando há keyframes, eles mandam em x/y/scale/opacity/rotation */
  keyframes?: Keyframe[];
  hidden?: boolean;
}

export interface TextLayer extends LayerBase {
  kind: 'text';
  text: string;
  size: number;
  weight: number;
  color: string;
  background?: string;
  align: 'left' | 'center' | 'right';
  font: 'sans' | 'mono';
  /** largura máxima em px */
  width?: number;
  /** anima palavra por palavra (stagger) */
  byWord?: boolean;
}

export interface ImageLayer extends LayerBase {
  kind: 'image';
  sourceId: string;
  /** largura em px no quadro final */
  width: number;
  radius?: number;
}

export interface ComponentLayer extends LayerBase {
  kind: 'component';
  /** nome do componente do GC Motion, ex.: "FraseDestaque" */
  component: string;
  props: Record<string, string | number | boolean>;
}

/** vídeo por cima do trecho de baixo (overlay, com ou sem alfa); o áudio do trecho de baixo continua */
export interface VideoLayer extends LayerBase {
  kind: 'video';
  sourceId: string;
  /** ponto de entrada no arquivo de origem (s) */
  in: number;
  /** largura em px no quadro final (padrão: a largura do vídeo final) */
  width?: number;
  /** sem o áudio da camada (padrão: true) */
  mute?: boolean;
  /** 0 a 2, quando mute é false */
  volume?: number;
  /** repete o vídeo se a camada durar mais que o arquivo */
  loop?: boolean;
}

export type Layer = TextLayer | ImageLayer | ComponentLayer | VideoLayer;

export const LAYER_ANIMS: { value: LayerAnim; label: string }[] = [
  { value: 'none', label: 'Nenhuma (corte)' },
  { value: 'fade', label: 'Aparecer' },
  { value: 'rise', label: 'Subir' },
  { value: 'drop', label: 'Descer' },
  { value: 'left', label: 'Da esquerda' },
  { value: 'right', label: 'Da direita' },
  { value: 'pop', label: 'Crescer' },
  { value: 'spring', label: 'Mola (spring)' },
  { value: 'blur', label: 'Desfoque' },
];

export const EASES: { value: Ease; label: string }[] = [
  { value: 'gc', label: 'GC (suave)' },
  { value: 'linear', label: 'Linear' },
  { value: 'in', label: 'Acelera' },
  { value: 'out', label: 'Desacelera' },
  { value: 'inOut', label: 'Acelera e desacelera' },
  { value: 'spring', label: 'Mola' },
];

export interface Note {
  id: string;
  /** tempo na timeline onde a observação foi feita */
  time: number;
  /** fim opcional, quando a observação se refere a um intervalo */
  end?: number;
  /** trecho ao qual a observação se refere (opcional) */
  clipId?: string;
  text: string;
  author: 'user' | 'claude';
  /** open = pedido pendente; done = resolvido */
  status: 'open' | 'done';
  /** resposta de quem resolveu */
  reply?: string;
  createdAt: string;
}

export interface Project {
  version: 1;
  name: string;
  /** briefing / roteiro / objetivo do anúncio */
  brief?: string;
  format: { width: number; height: number; fps: number };
  sources: Source[];
  clips: Clip[];
  texts: TextOverlay[];
  /** camadas animadas por cima do vídeo (texto, imagem, componentes do GC Motion), como as Sequences do Remotion */
  layers?: Layer[];
  /** música e efeitos sonoros (opcional) */
  audio?: AudioTrack[];
  notes: Note[];
  updatedAt?: string;
}

export const FORMATS = [
  { label: 'Vertical 9:16 (Reels/Stories/TikTok)', width: 1080, height: 1920 },
  { label: 'Feed 4:5', width: 1080, height: 1350 },
  { label: 'Quadrado 1:1', width: 1080, height: 1080 },
  { label: 'Horizontal 16:9', width: 1920, height: 1080 },
];

export function emptyProject(name: string): Project {
  return {
    version: 1,
    name,
    brief: '',
    format: { width: 1080, height: 1920, fps: 30 },
    sources: [],
    clips: [],
    texts: [],
    notes: [],
  };
}

export function uid(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2, 8);
}
