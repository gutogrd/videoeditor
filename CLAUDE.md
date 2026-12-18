# IA Moviemate: guia para o Claude

Editor de vídeo local para **anúncios verticais (9:16)**. A pessoa edita e orienta pela interface
(cortes, nomes de trechos, transições, textos e **observações**), e o Claude lê e altera o mesmo
arquivo de projeto. Não há servidor remoto: `npm run dev` sobe a interface e a API local (Vite) e o
FFmpeg faz a renderização.

## Onde fica cada coisa

- `projects/<slug>/project.json`: **a edição inteira**. É o contrato entre a interface e o Claude.
  O formato está em `shared/types.ts`.
- `projects/<slug>/media/`: vídeos brutos (fora do git).
- `projects/<slug>/renders/`: MP4 exportados (fora do git).
- `shared/timeline.ts`: cálculo de tempos (layout, transições, `locate`).
- `shared/ops.ts`: operações de edição (cortar, aparar, remover silêncios…).
- `server/render.ts`: monta os comandos FFmpeg a partir do projeto (render em etapas, ver "Render em etapas" abaixo).
- `scripts/cli.ts`: CLI (`npm run -s cli -- <comando>`).

## Fluxo de trabalho

Quando a pessoa disser "abre a edição X", "aplica as observações" ou algo parecido:

1. `npm run -s cli -- list` para achar o slug.
2. `npm run -s cli -- summary <slug>` **sempre antes de editar**. Mostra o briefing, a timeline
   com tempos, os textos e as observações já ligadas ao trecho e ao tempo da fonte.
3. Se precisar ver um ponto: `npm run -s cli -- frame <slug> <segundos>` gera um PNG; leia-o.
4. Edite `project.json` direto (Edit/Write ou um script node curto). A interface aberta recarrega
   sozinha e mostra "Projeto atualizado pelo Claude".
5. Para cada observação resolvida: `status: "done"` e `reply` com o que foi feito, em uma frase.
   Se não der para resolver, deixe `open` e explique no `reply`.
6. Sugestões próprias viram notas com `author: "claude"`, `status: "open"`. Não aplique mudanças
   grandes que não foram pedidas: sugira.
7. `npm run -s cli -- render <slug>` quando pedirem o vídeo final (ou a pessoa clica em Exportar).
   Opções: `--format mp4|gif|png`, `--crf 15|20|28` (alta/padrão/leve), `--from s --to s` (só um trecho).
   Para ver o quadro final com as camadas: `frame <slug> <s> --camadas`.

## Regras do formato

- Os trechos (`clips`) tocam em sequência. `in`/`out` são tempos **do arquivo de origem**.
- O tempo na timeline é calculado: cada trecho começa onde o anterior termina, menos a duração da
  `transition` de entrada (que sobrepõe os dois). Use `layout()`/`summary`, não some à mão.
- `transition` fica no trecho que **entra**. Sem `transition` (ou `type: "cut"`) = corte seco.
  Tipos: `fade`, `fadeblack`, `fadewhite`, `slideleft`, `slideright`, `slideup`, `wipeleft`,
  `circleopen`, `zoomin`. Duração típica: 0,2 a 0,5 s.
- `texts[].start/end` e `notes[].time` são tempos **da timeline** (não da fonte). Quando cortes
  mudam a timeline, as observações não se movem sozinhas: use `clipId` e o tempo da fonte mostrado
  no `summary` para achar o ponto certo.
- `fit: "cover"` (padrão) preenche o 9:16 cortando as sobras; `contain` mostra tudo com faixas.
- `zoom` ≥ 1 (punch-in), `volume` 0 a 2.
- Zoom progressivo: `zoomTo` (1 a 3). O zoom vai de `zoom` no início do trecho até `zoomTo` no fim, em
  linha reta, centralizado (ex.: `zoom: 1, zoomTo: 1.2` = de 100% a 120%). Sem `zoomTo` = zoom fixo.
- Textos: `\n` quebra linha; `size` em px na largura final (1080); `background` em `#RRGGBBAA`.
- IDs: qualquer string única curta (`c…` trechos, `t…` textos, `n…` notas).
- Mantenha o JSON válido e indentado com 2 espaços; a interface ignora arquivos quebrados.

## Contexto dos anúncios (GC)

- Vídeos verticais de 10 a 35 s para clínicas (odonto, estética) e energia solar, gravados a
  partir dos roteiros do GC Hub. O tom vem do título do roteiro: CASUAL, TÉCNICO ou DIRETO.
- O rosto aparece já no primeiro quadro. Ganchos costumam ser gravados em 2 ou 3 versões para
  teste: nomeie esses trechos "Gancho A/B/C".
- Corte silêncios e respiros longos (`silences` na CLI ou "Tirar silêncios" na interface).
- Não pode haver promessa de prazo, resultado ou condição de pagamento em texto na tela; avise se
  a fala tiver isso.
- CTA no fim: "Clica no botão… fala com a [CRC]".

## Desenvolvimento

- `npm run dev` (porta 5173), `npm run typecheck`.
- Para testar a interface: Playwright (`require('playwright')`) contra `localhost:5173`.
  O Chromium de teste não decodifica H.264; use vídeos de teste gerados com `ffmpeg -f lavfi`
  e saiba que o preview dos MP4 renderizados não toca nele.

## Na VPS (servidor de produção)

`server/main.ts` (`npm run build && npm start`, ou o `Dockerfile`/`docker-compose.yml`) serve a
interface compilada, a API (`server/api.ts`, a mesma do `npm run dev`) e o login (`server/auth.ts`,
Supabase Auth por cookie HttpOnly; integrações com `Authorization: Bearer` de `MOVIEMATE_API_TOKENS`).
Projetos em `MOVIEMATE_DATA_DIR` (`/data` no container). Avisos ao vivo por SSE em `/api/events`.
`/api/projects/<slug>/summary` e `/frame?t=` dão ao Claude o mesmo que a CLI. Guia: `DEPLOY.md`.

## Modo lateral do Claude (página publicada)

A mesma interface também roda como página do Claude (artifact), para usar na lateral sem rodar
nada localmente. `npm run build:artifact` gera `dist-artifact/`.

- Artifact atual: slug `aef134c0-c20f-451b-ba4a-6a03345900e1` (IA Moviemate). Logo: `src/assets/logo-gc.png` (símbolo GC branco, do Drive).
- Projeto no banco da página: documento `projects/<slug>` = `{ name, updatedAt, content }`, onde
  `content` é o `project.json` inteiro como string. Renders: `renders/<slug>` = `{ items: [{ file, createdAt }] }`.
- Mídia e renders são arquivos da própria página, no mesmo caminho do modo local:
  `projects/<slug>/media/…` e `projects/<slug>/renders/…`.
- As fontes já trazem `silences` (calculados no import), porque a página não roda FFmpeg.

Fluxo: `db_get projects/<slug>` → gravar o `content` em `projects/<slug>/project.json` local →
editar/renderizar com a CLI → `db_write` (set, com `ifVersion`) do novo `content`. Para mídia ou
render novos: montar a pasta da página (dist-artifact + projects/<slug>/media|renders) e publicar
com `publish_files` em modo patch, só os arquivos novos.

## Camadas e componentes (estilo Remotion)

`layers[]` fica por cima do vídeo e dos `texts`. Tudo é função do tempo, então a prévia e o MP4 batem.

- Campos comuns: `id` (`l…`), `name`, `track` (0 = embaixo; maior fica por cima), `start`/`end` (tempo da
  timeline), `transform` {x, y (px a partir do centro), scale, opacity 0–1, rotation (graus)}, `enter`/`exit`
  {anim, duration}, `keyframes`, `hidden`.
- `kind: "component"` + `component` + `props`: componentes do GC Motion. Liste nomes e campos com
  `npm run -s cli -- components`. `*palavra*` marca o destaque em teal. Use frases curtas (até 3 palavras no
  destaque) e nada de promessa de prazo, resultado ou pagamento.
- `kind: "text"`: `text`, `size`, `weight`, `color`, `background?`, `align`, `font` (`sans`|`mono`), `width?`,
  `byWord` (entra palavra por palavra).
- `kind: "image"`: `sourceId` de uma fonte com `kind: "image"` (png/jpg/webp/svg importados), `width`, `radius?`.
- `kind: "video"`: vídeo por cima do trecho de baixo (overlay, com ou sem alfa): `sourceId`, `in` (ponto de entrada na fonte, s),
  `width?` (px, padrão = largura do vídeo), `mute?` (padrão `true`; `false` mixa o áudio da camada), `volume?` 0–2, `loop?`.
  O upload aceita `.mov` e `.webm`; fontes com canal alfa ganham `hasAlpha: true`. Na prévia tudo anima como as outras camadas;
  no MP4 o FFmpeg sobrepõe o vídeo **entre o vídeo base (com os `texts`) e as demais camadas** (texto/imagem/componentes ficam
  sempre por cima, qualquer que seja a faixa), com `transform` fixo (x, y, scale, opacity, rotation) e entrada/saída como fade;
  keyframes e as outras animações valem só na prévia.
- Animações de entrada/saída: `none`, `fade`, `rise`, `drop`, `left`, `right`, `pop`, `spring`, `blur`
  (ver `LAYER_ANIMS` em `shared/types.ts`).
- `keyframes`: `[{ t (s desde o início da camada), x, y, scale, opacity, rotation, ease }]`; com keyframes,
  eles mandam no transform. `ease`: `linear`, `in`, `out`, `inOut`, `gc` (curva do GC Motion), `spring`.
- Render: as camadas são desenhadas quadro a quadro num Chromium sem janela (Playwright) e sobrepostas
  pelo FFmpeg. Localmente precisa de `npm i -D playwright && npx playwright install chromium`.
- Fila: Exportar adiciona pedidos a uma fila (um render por vez); a API é `/api/queue`.

## Faixas de áudio (música e efeitos sonoros)

`audio[]` (opcional) fica por cima da voz dos trechos. Cada item: `{ id (a…), kind: "music"|"sfx", sourceId, start,
in, out, volume, fadeIn?, fadeOut?, duck?, name?, track? }`.

- `sourceId` aponta para uma fonte com `kind: "audio"` (mp3/wav/m4a/aac/ogg). Importe com `cli import <slug> musica.mp3`
  (vai para `media/audio/`; não entra na timeline sozinho) ou pelo upload da interface.
- `start` = onde a faixa começa **na timeline**; `in`/`out` = trecho usado **do arquivo de origem**. A faixa dura `out − in`
  e o que passar do fim do vídeo é cortado.
- `volume` 0 a 2 (1 = original); `fadeIn`/`fadeOut` em segundos; `track` 0 ou 1 (pista na timeline, só visual).
- `duck: true` (música): abaixa a faixa enquanto há fala nos trechos de vídeo (compressor com a voz como chave).
  Na prévia é aproximado (×0,3 quando o tempo da fonte não está em `silences`).
- Render em **dois passos** quando há `audio` (ou camada de vídeo com `mute: false`): 1) vídeo + voz dos trechos, como sempre,
  num temporário; 2) um FFmpeg só de áudio mixa as faixas por cima da voz (duck, amix, limitador, loudnorm −14 LUFS) e junta ao
  vídeo sem recodificar. Assim a memória não cresce com o número de faixas. Respeita `--from/--to`. Cancelar na fila mata o passo
  em curso e apaga os temporários. Sem `audio`, o render é um passo só e o áudio é o de sempre.
- `summary` lista a seção "Áudio" com todas as faixas.

## Render em etapas (memória baixa)

O MP4 NÃO sai de um filtergraph único (isso crescia com o número de trechos e estourava a memória). `renderProject` faz, um FFmpeg por vez
e cada um com no máximo 2 entradas:

1. **Trechos**: cada pedaço de trecho vira um intermediário `.mov` em `projects/<slug>/.tmp/seq-*` (H.264 crf 10 ultrafast + PCM 48 kHz estéreo),
   com o mesmo enquadramento de sempre (fit, zoom/zoomTo, volume, `anullsrc` se a fonte não tem áudio) e duração exata em QUADROS (`frameLayout`,
   a partir de `layout()`; `-ss` de entrada, sem recorte na saída).
2. **Junções**: cada transição é um intermediário (xfade + acrossfade entre a ponta do trecho anterior e o começo do seguinte, com a duração de
   `effectiveTransition`); o que não tem transição é concatenado pelo demuxer concat, sem recodificar. Se um trecho for mais curto que as duas
   transições dele, usa-se o caminho de emergência (acumula de dois em dois).
3. **Passada final**: lê a lista concat (1 entrada) e aplica textos, camadas de vídeo e as camadas do navegador, gerando o MP4 (libx264 + AAC).
4. **Áudio** (só com `audio` ou camada de vídeo com som): o passo de mixagem de sempre.

`--from/--to` cortam já na etapa 1 (só se geram os trechos que tocam a janela; camadas, textos e faixas são deslocados para a janela).
O progresso é por etapa (trechos 50%, junções 15%, final 30%, áudio 5%, sem contar as camadas do navegador) e os temporários são apagados
no `finally` (erro ou cancelamento). A duração sai arredondada ao quadro da `layout()`.

## Animações (B-roll ilustrativo)

`animations/<nome>/index.html` é uma animação em SVG que expõe `window.render(t)` e
`window.DURATION`. Aberta no navegador, ela toca sozinha. Para gerar o MP4 9:16 (1080x1920):
`node animations/render.cjs animations/<nome>/index.html saida.mp4`, depois `cli import` no projeto.
Sempre ilustração, nunca paciente real. Existente: `restauracao` (cárie → remoção → resina →
fotopolimerização → polimento → resultado, 8 s).

## Visual (design system da GC)

A interface segue o **GC Motion** (repositório `gutogrd/design-sys`, pasta `gc-motion/`), tema escuro:
fundo `#080c10` com malha teal, Plus Jakarta Sans (texto) e IBM Plex Mono (tempos, rótulos), teal
`#0d9488` como única cor de marca (`#5eead4` para texto/traço). Âmbar só para observação aberta.
Os ícones estão em `src/icons.tsx` (traço na cor do texto, detalhe apagado, acento teal), inclusive
um por tipo de transição. Cores dos trechos = cores de módulo do GC Hub.
