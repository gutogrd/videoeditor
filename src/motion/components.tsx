// Componentes do GC Motion (design-sys/gc-motion) como funções do tempo, no padrão do Remotion.
// Cada componente recebe t (segundos desde o início da camada), len (duração da camada) e as props.
// O texto, os tamanhos e as regras vêm do manual do GC Motion; o movimento é o mesmo dos previews,
// mas calculado a partir de t, então a prévia e o MP4 ficam idênticos.
import type { CSSProperties, ReactNode } from 'react';
import { clamp, Easing, grow, pop, rise, slide } from './anim';

export type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'bool';
export interface Field {
  key: string;
  label: string;
  type: FieldType;
  options?: { value: string; label: string }[];
  hint?: string;
}
type Props = Record<string, string | number | boolean>;
interface CProps { t: number; len: number; p: Props; logo?: string }
export interface ComponentDef {
  name: string;
  label: string;
  group: 'Falas' | 'Dados' | 'Processo' | 'Marca';
  description: string;
  /** duração sugerida ao inserir (s) */
  duration: number;
  fields: Field[];
  defaults: Props;
  render: (c: CProps) => ReactNode;
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
const lines = (v: unknown) => str(v).split('\n').map((l) => l.trim()).filter(Boolean);
const FUNDO: Field = {
  key: 'fundo',
  label: 'Fundo',
  type: 'select',
  options: [
    { value: 'malha', label: 'Malha da marca (cena cheia)' },
    { value: 'nenhum', label: 'Transparente (sobre o vídeo)' },
  ],
};

/** fundo de cena: malha + brilho opcional */
function Scene({ p, glowTop, children }: { p: Props; glowTop?: number; children: ReactNode }) {
  const cheia = p.fundo !== 'nenhum';
  return (
    <>
      {cheia && <div className="gcm-fill gcm-grid" />}
      {cheia && glowTop !== undefined && <div className="gcm-glow" style={{ top: glowTop }} />}
      <div className={`gcm-safe ${cheia ? '' : 'gcm-shadow'}`}>{children}</div>
    </>
  );
}

/** "Lead demais não *paga conta.*" → palavras, com as marcadas entre * como chave */
function words(frase: string) {
  const out: { w: string; key: boolean }[] = [];
  let key = false;
  for (const raw of frase.split(/\s+/).filter(Boolean)) {
    let w = raw;
    const starts = w.startsWith('*');
    if (starts) { key = true; w = w.slice(1); }
    const ends = w.endsWith('*');
    if (ends) w = w.slice(0, -1);
    out.push({ w, key });
    if (ends) key = false;
  }
  return out;
}

function Frase({ t, frase, from }: { t: number; frase: string; from: number }) {
  const ws = words(frase);
  return (
    <div className="gcm-frase t-display">
      {ws.map((x, k) => {
        const i = from + k;
        return (
          <span key={k} className={`w ${x.key ? 'key' : ''}`} style={rise(t, i)}>
            {x.key && <span className="box" style={{ transform: `scaleX(${grow(t, i * 0.1 + 0.3)})` }} />}
            {x.w}
          </span>
        );
      })}
    </div>
  );
}

const fmtNum = (v: number, d: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

export const COMPONENTS: ComponentDef[] = [
  {
    name: 'FraseDestaque',
    label: 'Frase destaque',
    group: 'Falas',
    description: 'A frase que resume a fala, palavra por palavra, com a palavra-chave em teal.',
    duration: 3.5,
    fields: [
      { key: 'rotulo', label: 'Rótulo (opcional)', type: 'text' },
      { key: 'frase', label: 'Frase', type: 'textarea', hint: 'Marque a palavra-chave entre asteriscos: não *paga conta.* (até 3 palavras)' },
      { key: 'apoio', label: 'Linha de apoio (opcional)', type: 'text' },
      FUNDO,
    ],
    defaults: { rotulo: 'Verdade incômoda', frase: 'Lead demais não *paga conta.*', apoio: 'Fica bonito no relatório.', fundo: 'malha' },
    render: ({ t, p }) => {
      const n = words(str(p.frase)).length;
      return (
        <Scene p={p} glowTop={300}>
          {str(p.rotulo) && <span className="gcm-chip t-rotulo" style={rise(t, 0)}>{str(p.rotulo)}</span>}
          <Frase t={t} frase={str(p.frase)} from={1} />
          {str(p.apoio) && <p className="t-corpo c-muted" style={rise(t, n + 2)}>{str(p.apoio)}</p>}
        </Scene>
      );
    },
  },
  {
    name: 'NumeroDestaque',
    label: 'Número destaque',
    group: 'Dados',
    description: 'Um número grande que conta até o valor, com rótulo e a definição.',
    duration: 4,
    fields: [
      { key: 'rotulo', label: 'Rótulo', type: 'text' },
      { key: 'valor', label: 'Valor', type: 'number' },
      { key: 'casas', label: 'Casas decimais', type: 'number' },
      { key: 'prefixo', label: 'Prefixo (ex.: R$)', type: 'text' },
      { key: 'sufixo', label: 'Sufixo (ex.: %)', type: 'text' },
      { key: 'apoio', label: 'Linha de apoio', type: 'text' },
      { key: 'nota', label: 'Definição / fonte', type: 'text' },
      FUNDO,
    ],
    defaults: { rotulo: 'Custo por lead qualificado', valor: 28.29, casas: 2, prefixo: 'R$', sufixo: '', apoio: 'Clínica odontológica, 30 dias de Meta Ads.', nota: 'Lead qualificado = 3+ mensagens na conversa.', fundo: 'malha' },
    render: ({ t, p }) => {
      const v = Number(p.valor) || 0;
      const d = Math.max(0, Math.min(4, Number(p.casas) || 0));
      const cnt = v * (1 - Math.pow(1 - clamp((t - 0.3) / 1.2), 3));
      return (
        <Scene p={p} glowTop={420}>
          {str(p.rotulo) && <span className="gcm-chip t-rotulo" style={rise(t, 0)}>{str(p.rotulo)}</span>}
          <div className="t-numero gcm-numero" style={pop(t, 1)}>
            {str(p.prefixo) && <small>{str(p.prefixo)}</small>}
            <span>{fmtNum(cnt, d)}</span>
            {str(p.sufixo) && <small className="suf">{str(p.sufixo)}</small>}
          </div>
          {str(p.apoio) && <p className="t-corpo c-muted" style={rise(t, 4)}>{str(p.apoio)}</p>}
          {str(p.nota) && <p className="t-nota" style={rise(t, 6)}>{str(p.nota)}</p>}
        </Scene>
      );
    },
  },
  {
    name: 'Funil',
    label: 'Funil',
    group: 'Dados',
    description: 'Onde a clínica perde paciente: barras por etapa, o gargalo em âmbar.',
    duration: 5,
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', hint: 'Use *palavra* para âmbar' },
      { key: 'etapas', label: 'Etapas', type: 'textarea', hint: 'Uma por linha: Nome | quantidade. Termine com ! para marcar o gargalo.' },
      { key: 'gargalo', label: 'Chip do gargalo', type: 'text' },
      FUNDO,
    ],
    defaults: { titulo: 'Onde o paciente *trava?*', etapas: 'Conversas | 300\nRespondidas | 245\nAgendou | 60 !\nVeio | 42\nFechou | 19', gargalo: 'Gargalo · Agendamento', fundo: 'malha' },
    render: ({ t, p }) => {
      const et = lines(p.etapas).map((l) => {
        const g = l.endsWith('!');
        const [nome, q] = l.replace(/!$/, '').split('|').map((x) => x.trim());
        return { nome, q: Number(q) || 0, g };
      });
      const max = Math.max(1, ...et.map((e) => e.q));
      return (
        <Scene p={p}>
          <div className="t-headline" style={rise(t, 0)}>{accentWarn(str(p.titulo))}</div>
          <div className="gcm-funil">
            {et.map((e, i) => (
              <div key={i} className={`etapa ${e.g ? 'is-gargalo' : ''}`}>
                <div className="barra t-title" style={{ width: `${Math.max(24, (e.q / max) * 100)}%`, transform: `scaleX(${grow(t, (i + 1) * 0.3, 0.7)})` }}>{e.nome}</div>
                <span className="qtd" style={{ opacity: clamp((t - (i + 1) * 0.3 - 0.3) / 0.3) }}>{e.q}</span>
              </div>
            ))}
          </div>
          {str(p.gargalo) && <span className="gcm-chip is-warn t-rotulo" style={rise(t, 9 + et.length)}>{str(p.gargalo)}</span>}
        </Scene>
      );
    },
  },
  {
    name: 'FluxoSAP',
    label: 'Fluxo SAP',
    group: 'Processo',
    description: 'Do anúncio à venda: a etapa de que você está falando acende.',
    duration: 5,
    fields: [
      { key: 'rotulo', label: 'Rótulo', type: 'text' },
      { key: 'etapas', label: 'Etapas', type: 'textarea', hint: 'Uma por linha' },
      { key: 'acesa', label: 'Etapa acesa (1, 2, 3…; 0 = percorre todas)', type: 'number' },
      FUNDO,
    ],
    defaults: { rotulo: 'Do anúncio à venda', etapas: 'Campanhas\nAtendimento\nAvanço\nConversão', acesa: 2, fundo: 'malha' },
    render: ({ t, len, p }) => {
      const et = lines(p.etapas);
      const fixed = Number(p.acesa) || 0;
      const on = fixed > 0 ? fixed - 1 : Math.min(et.length - 1, Math.floor(clamp((t - 0.6) / Math.max(0.1, len - 0.9)) * et.length));
      return (
        <Scene p={p} glowTop={640}>
          {str(p.rotulo) && <span className="t-rotulo c-muted" style={rise(t, 0)}>{str(p.rotulo)}</span>}
          <div className="gcm-fluxo t-title">
            {et.map((e, i) => (
              <span key={i} style={{ display: 'contents' }}>
                <span className={`no ${t > 0.6 && i === on ? 'is-on' : ''}`} style={pop(t, i + 1)}>{e}</span>
                {i < et.length - 1 && <span className="seta" style={rise(t, i + 1.5)}>↓</span>}
              </span>
            ))}
          </div>
        </Scene>
      );
    },
  },
  {
    name: 'Comparativo',
    label: 'Comparativo',
    group: 'Processo',
    description: 'O jeito comum ✕ o jeito GC, empilhados.',
    duration: 5,
    fields: [
      { key: 'ladoA', label: 'Título do lado ✕', type: 'text' },
      { key: 'itensA', label: 'Itens ✕', type: 'textarea', hint: 'Um por linha' },
      { key: 'ladoB', label: 'Título do lado ✓', type: 'text' },
      { key: 'itensB', label: 'Itens ✓', type: 'textarea', hint: 'Um por linha' },
      FUNDO,
    ],
    defaults: { ladoA: 'Agência tradicional', itensA: 'Para no custo por lead\nRelatório só da plataforma', ladoB: 'Estratégia GC', itensB: 'Acompanha o que acontece depois do clique\nCruza mídia com o comercial\nMostra a etapa que trava', fundo: 'malha' },
    render: ({ t, p }) => (
      <Scene p={p}>
        <div className="gcm-comp">
          <div className="col is-neg" style={slide(t, 0)}>
            <span className="t-rotulo c-neg">{str(p.ladoA)}</span>
            {lines(p.itensA).map((x, i) => <div key={i} className="item"><span className="ico">✕</span><span className="t-corpo">{x}</span></div>)}
          </div>
          <div className="col is-gc" style={slide(t, 4)}>
            <span className="t-rotulo c-accent">{str(p.ladoB)}</span>
            {lines(p.itensB).map((x, i) => <div key={i} className="item" style={rise(t, 5 + i)}><span className="ico">✓</span><span className="t-corpo">{x}</span></div>)}
          </div>
        </div>
      </Scene>
    ),
  },
  {
    name: 'Lista',
    label: 'Lista',
    group: 'Processo',
    description: 'Passo a passo numerado 01, 02, 03…',
    duration: 4.5,
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', hint: 'Use *palavra* para teal' },
      { key: 'itens', label: 'Itens', type: 'textarea', hint: 'Um por linha' },
      FUNDO,
    ],
    defaults: { titulo: 'Os 4 pilares do *SAP*', itens: 'Aquisição\nAtendimento\nConversão\nOtimização', fundo: 'malha' },
    render: ({ t, p }) => (
      <Scene p={p}>
        <div className="t-headline" style={rise(t, 0)}>{accent(str(p.titulo))}</div>
        <div className="gcm-lista">
          {lines(p.itens).map((x, i) => (
            <div key={i} className="li" style={rise(t, 2 + i * 2)}>
              <span className="n t-rotulo">{String(i + 1).padStart(2, '0')}</span>
              <span className="t-title">{x}</span>
            </div>
          ))}
        </div>
      </Scene>
    ),
  },
  {
    name: 'Alerta',
    label: 'Alerta (mito → verdade)',
    group: 'Falas',
    description: 'O mito riscado em âmbar e a correção em teal logo abaixo.',
    duration: 4.5,
    fields: [
      { key: 'mito', label: 'Mito', type: 'text' },
      { key: 'rotulo', label: 'Rótulo da verdade', type: 'text' },
      { key: 'verdade', label: 'Verdade', type: 'textarea', hint: 'Marque a chave entre asteriscos' },
      FUNDO,
    ],
    defaults: { mito: 'Mais leads = mais vendas', rotulo: 'Na prática', verdade: 'Lead só começa. *Processo vende.*', fundo: 'malha' },
    render: ({ t, p }) => (
      <Scene p={p}>
        <span className="gcm-chip is-warn t-rotulo" style={rise(t, 0)}>Mito</span>
        <div className="gcm-mito t-headline" style={rise(t, 1)}>
          {str(p.mito)}
          <span className="risco" style={{ transform: `scaleX(${grow(t, 0.9)})` }} />
        </div>
        <span className="gcm-chip t-rotulo" style={rise(t, 6)}>{str(p.rotulo)}</span>
        <Frase t={t} frase={str(p.verdade)} from={7} />
      </Scene>
    ),
  },
  {
    name: 'Conversa',
    label: 'Conversa',
    group: 'Processo',
    description: 'Atendimento no WhatsApp com a demora visível.',
    duration: 5,
    fields: [
      { key: 'rotulo', label: 'Rótulo', type: 'text' },
      { key: 'mensagens', label: 'Mensagens', type: 'textarea', hint: 'Uma por linha. "L:" = lead, "C:" = clínica, "!" = aviso de demora. Hora no fim com @ 14:02' },
      FUNDO,
    ],
    defaults: { rotulo: 'Atendimento · 14:02', mensagens: 'L: Oi! Quanto custa o clareamento? @ 14:02\n! 3h 40min sem resposta\nC: Olá! O valor depende da avaliação. @ 17:42\nL: Ah, já marquei em outro lugar. @ 17:50', fundo: 'malha' },
    render: ({ t, p }) => (
      <Scene p={p}>
        {str(p.rotulo) && <span className="t-rotulo c-muted" style={rise(t, 0)}>{str(p.rotulo)}</span>}
        <div className="gcm-chat">
          {lines(p.mensagens).map((l, i) => {
            const at = 1 + i * 3.3;
            if (l.startsWith('!')) return <span key={i} className="gap gcm-chip is-warn t-rotulo" style={pop(t, at)}>{l.slice(1).trim()}</span>;
            const who = l.startsWith('C:') ? 'clinica' : 'lead';
            const [txt, hora] = l.replace(/^[LC]:\s*/, '').split('@').map((x) => x.trim());
            return <div key={i} className={`msg ${who}`} style={rise(t, at)}>{txt}{hora && <span className="hora">{hora}</span>}</div>;
          })}
        </div>
      </Scene>
    ),
  },
  {
    name: 'MonitorPulse',
    label: 'Monitor Pulse',
    group: 'Dados',
    description: 'O diagnóstico do GC Pulse: status, linha de pulso e a ação.',
    duration: 5,
    fields: [
      {
        key: 'status', label: 'Status', type: 'select',
        options: [
          { value: 'healthy', label: 'Saudável' }, { value: 'attention', label: 'Atenção' },
          { value: 'critical', label: 'Crítico' }, { value: 'alert', label: 'Alerta' },
        ],
      },
      { key: 'gargalo', label: 'Gargalo agora (opcional)', type: 'text' },
      { key: 'acao', label: 'Ação', type: 'text' },
      FUNDO,
    ],
    defaults: { status: 'attention', gargalo: 'Agendamento: só 1 em cada 4 conversas vira consulta.', acao: 'Responder em até 5 min no horário comercial.', fundo: 'malha' },
    render: ({ t, p }) => {
      const st = str(p.status) || 'attention';
      const label = { healthy: 'Saudável', attention: 'Atenção', critical: 'Crítico', alert: 'Alerta' }[st] ?? st;
      const beat = (t % 2.4) / 2.4;
      const dash = 1400 * (1 - Easing.inOut(clamp(beat / 0.6)));
      const blink = 0.675 + 0.325 * Math.cos(((t % 1.2) / 1.2) * Math.PI * 2);
      return (
        <Scene p={p}>
          <div className="gcm-pulse" style={pop(t, 0)}>
            <div className="marca">GC Pulse<i>.</i></div>
            <span className={`status s-${st}`}><span className="dot" style={{ opacity: blink }} />{label}</span>
            <svg className={`s-${st}`} viewBox="0 0 840 200" width="100%" height="200" aria-hidden="true">
              <path d="M0 100 H240 L280 100 L310 30 L350 170 L385 60 L410 100 H600 L630 80 L655 120 L680 100 H840" style={{ strokeDashoffset: dash }} />
            </svg>
            {str(p.gargalo) && <div className="acao" style={rise(t, 4)}><b>Gargalo agora</b>{str(p.gargalo)}</div>}
            {str(p.acao) && <div className="acao" style={rise(t, 6)}><b>Ação</b>{str(p.acao)}</div>}
          </div>
        </Scene>
      );
    },
  },
  {
    name: 'Assinatura',
    label: 'Assinatura',
    group: 'Marca',
    description: 'Quem está falando, no canto inferior, sobre o vídeo.',
    duration: 3,
    fields: [
      { key: 'nome', label: 'Nome', type: 'text' },
      { key: 'cargo', label: 'Linha de baixo', type: 'text' },
    ],
    defaults: { nome: 'Guto', cargo: 'Estratégia GC · Aquisição previsível' },
    render: ({ t, p }) => (
      <div className="gcm-assin">
        <div className="barra" style={{ transform: `scaleY(${grow(t, 0, 0.5)})` }} />
        <div className="txt">
          <span className="nome gcm-shadow" style={slide(t, 1)}>{str(p.nome)}</span>
          <span className="t-rotulo gcm-shadow" style={{ ...slide(t, 2), color: '#5eead4' }}>{str(p.cargo)}</span>
        </div>
      </div>
    ),
  },
  {
    name: 'CTAFinal',
    label: 'CTA final',
    group: 'Marca',
    description: 'O convite final com botão e endereço (últimos 3–4 s).',
    duration: 4,
    fields: [
      { key: 'titulo', label: 'Chamada', type: 'textarea', hint: 'Use *trecho* para teal' },
      { key: 'botao', label: 'Botão', type: 'text' },
      { key: 'url', label: 'Endereço (opcional)', type: 'text' },
      { key: 'nota', label: 'Nota (opcional)', type: 'text' },
      { key: 'logo', label: 'Mostrar logo da GC', type: 'bool' },
      FUNDO,
    ],
    defaults: { titulo: 'Antes de aumentar a verba, descubra *onde sua clínica perde pacientes.*', botao: 'Fazer diagnóstico →', url: 'estrategiagc.com.br/diagnostico', nota: 'Leva cerca de 3 minutos.', logo: false, fundo: 'malha' },
    render: ({ t, p, logo }) => (
      <Scene p={p} glowTop={700}>
        <div className="gcm-cta" style={{ display: 'contents' }}>
          {p.logo && logo && <img className="logo" src={logo} alt="" style={{ ...rise(t, 0), height: 72, alignSelf: 'flex-start' }} />}
          <div className="t-headline" style={rise(t, 0)}>{accent(str(p.titulo))}</div>
          <span className="botao" style={{ ...pop(t, 4), display: 'inline-flex', alignItems: 'center', padding: '44px 64px', borderRadius: 36, background: 'var(--accent)', color: '#fff', fontSize: 52, fontWeight: 700, letterSpacing: '-0.02em', boxShadow: 'var(--shadow-glow)', alignSelf: 'flex-start' }}>{str(p.botao)}</span>
          {str(p.url) && <span className="url" style={{ ...rise(t, 6), fontFamily: 'var(--font-mono)', fontSize: 34, color: 'var(--accent-strong)' }}>{str(p.url)}</span>}
          {str(p.nota) && <span className="t-nota" style={rise(t, 8)}>{str(p.nota)}</span>}
        </div>
      </Scene>
    ),
  },
  {
    name: 'Transicao',
    label: 'Transição GC',
    group: 'Marca',
    description: 'Painel teal com a malha varre a tela de baixo para cima (virada de bloco).',
    duration: 0.6,
    fields: [],
    defaults: {},
    render: ({ t, len }) => {
      const u = clamp(t / Math.max(0.1, len));
      const y = u < 0.5 ? 100 * (1 - Easing.inOut(u * 2)) : -100 * Easing.inOut((u - 0.5) * 2);
      return <div className="gcm-wipe" style={{ top: 0, transform: `translateY(${y}%)` }} />;
    },
  },
  {
    name: 'Legenda',
    label: 'Legenda karaokê',
    group: 'Falas',
    description: 'Legenda palavra por palavra; a palavra falada acende em teal.',
    duration: 3,
    fields: [
      { key: 'texto', label: 'Texto falado', type: 'textarea', hint: 'As palavras acendem em ritmo igual ao longo da camada' },
    ],
    defaults: { texto: 'o problema não é o anúncio' },
    render: ({ t, len, p }) => {
      const ws = str(p.texto).split(/\s+/).filter(Boolean);
      const cur = Math.floor((t / Math.max(0.1, len)) * ws.length);
      return (
        <div className="gcm-legenda t-legenda">
          {ws.map((w, k) => <span key={k} className={`w ${k < cur ? 'is-said' : ''} ${k === cur ? 'is-active' : ''}`}>{w}</span>)}
        </div>
      );
    },
  },
];

export const componentDef = (name: string) => COMPONENTS.find((c) => c.name === name);

/** "*trecho*" em teal */
function accent(s: string) { return marked(s, 'c-accent'); }
function accentWarn(s: string) { return marked(s, 'c-warn'); }
function marked(s: string, cls: string): ReactNode {
  const parts = s.split('*');
  return parts.map((x, i) => (i % 2 ? <span key={i} className={cls}>{x}</span> : <span key={i}>{x}</span>));
}

export type { CSSProperties };
