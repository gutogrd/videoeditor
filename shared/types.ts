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
