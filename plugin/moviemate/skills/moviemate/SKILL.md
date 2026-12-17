---
name: moviemate
description: Edita vídeos e anúncios verticais (Reels, Stories, TikTok, 9:16) no IA Moviemate, o editor de vídeo da Estratégia GC. Use sempre que a pessoa pedir para editar, cortar, montar, legendar, exportar ou renderizar um vídeo ou anúncio; abrir "a edição", "o projeto" ou "o Moviemate"; aplicar ou responder observações da timeline; tirar silêncios; trocar o gancho; pôr transição, zoom, texto, componente GC Motion ou CTA; ou quando enviar vídeos brutos de um roteiro do GC Hub. O trabalho é feito DENTRO do Moviemate (no project.json que a interface mostra), nunca com um ffmpeg solto por fora.
---

# IA Moviemate

O IA Moviemate é o editor de vídeo da GC. A pessoa vê e orienta a edição pela interface: timeline,
nomes de trechos, transições, textos, camadas e **observações** presas a um ponto do vídeo. O Claude
lê e altera **o mesmo projeto**, e a interface aberta recarrega sozinha mostrando "Projeto atualizado
pelo Claude".

**Regra principal:** quando o pedido for sobre editar vídeo, abra o Moviemate e faça a edição nele.
Não monte o vídeo com comandos FFmpeg avulsos, não crie arquivos de edição paralelos e não entregue
"um script para rodar". Tudo o que for mudado precisa aparecer na timeline da pessoa.

- Repositório: `gutogrd/videoeditor` (branch de trabalho atual: `claude/eloquent-johnson-y7aoff`; se
  não existir, use a padrão).
- Página publicada (modo lateral): artifact slug `aef134c0-c20f-451b-ba4a-6a03345900e1`, link
  https://claude.ai/artifact/NbxBTJWVTTFSfo8Zm3SetQ.

## 1. Escolher como abrir

| Situação | Modo |
| --- | --- |
| Existe `MOVIEMATE_URL` (ou a pessoa fala do Moviemate da VPS / passa o endereço) | **VPS**: API com token |
| Há shell e o repositório (ou dá para cloná-lo) | **Local**: CLI + `project.json` |
| Conversa no claude.ai sem shell, ou a pessoa usa o Moviemate na lateral | **Página**: banco do artifact |
| Os dois (sessão com shell e a pessoa olhando a lateral) | Edite local e grave no banco da página no fim |

Se não souber qual edição é, liste os projetos (`cli list` ou `db_list` na coleção `projects`) e
pergunte só se houver mais de um candidato plausível.

### Modo VPS (app da GC na VPS)

O Moviemate instalado na VPS é o principal: a pessoa edita pelo navegador de qualquer lugar e o
Claude edita o mesmo projeto pela API. Endereço em `MOVIEMATE_URL` (ex.: https://moviemate.seudominio.com.br)
e token em `MOVIEMATE_TOKEN` (enviado como `Authorization: Bearer`). Se faltar algum dos dois, peça
à pessoa (o token fica em `MOVIEMATE_API_TOKENS` no `.env` da VPS; nunca o repita no chat).

```bash
H="Authorization: Bearer $MOVIEMATE_TOKEN"
curl -s -H "$H" "$MOVIEMATE_URL/api/projects"                          # lista
curl -s -H "$H" "$MOVIEMATE_URL/api/projects/<slug>/summary"           # SEMPRE antes de editar
curl -s -H "$H" "$MOVIEMATE_URL/api/projects/<slug>" -o project.json   # baixa o JSON
# ... edite project.json ...
curl -s -H "$H" -X PUT --data-binary @project.json "$MOVIEMATE_URL/api/projects/<slug>"
curl -s -H "$H" "$MOVIEMATE_URL/api/projects/<slug>/frame?t=3.5&camadas" -o quadro.png   # ver um ponto
curl -s -H "$H" -X POST -d '{"format":"mp4"}' "$MOVIEMATE_URL/api/projects/<slug>/render" # renderizar
curl -s -H "$H" "$MOVIEMATE_URL/api/queue"                              # acompanhar
```

Upload: `POST /api/projects/<slug>/upload?name=arquivo.mp4` com o arquivo no corpo
(`--data-binary @arquivo.mp4`). Novo projeto: `POST /api/projects` com `{"name": "..."}`.
Renders: `GET /api/projects/<slug>/renders` e `GET /files/<slug>/<arquivo>`. Quem estiver com o
editor aberto vê a mudança na hora. Mande a pessoa abrir `MOVIEMATE_URL/#<slug>`.

### Modo local

1. Ache o repositório: o diretório atual, `~/videoeditor`, ou outro com `scripts/cli.ts` e
   `shared/types.ts`. Se não houver, clone `gutogrd/videoeditor` (no Claude Code na nuvem, anexe-o
   antes com `add_repo`). Depois `npm install`.
2. Requisitos: FFmpeg no PATH. Para renderizar camadas e componentes, Playwright com Chromium.
3. Se a pessoa quiser ver a interface: `npm run dev` (porta 5173) em segundo plano.
4. Leia o `CLAUDE.md` do repositório: ele tem os detalhes atualizados do formato.

### Modo página (lateral do Claude)

1. Abra o artifact para a pessoa ver (link acima) e diga que é ali que a edição vai aparecer.
2. `db_get` com `slug` do artifact e `path: "projects/<slug-do-projeto>"`. O documento é
   `{ name, updatedAt, content }`; `content` é o `project.json` inteiro como string. Guarde o `version`.
3. Edite o JSON (de preferência gravando em `projects/<slug>/project.json` local e usando a CLI, se
   houver shell).
4. `db_write` com `op: "set"`, `ifVersion` lido, e `data: { name, updatedAt: <agora ISO>, content }`.
   Se recusar por versão, leia de novo, reaplique e reenvie.
5. A página não roda FFmpeg. Render e mídia nova exigem shell: renderize localmente e publique o
   arquivo na página (`publish_files`, modo patch) em `projects/<slug>/renders/…`, e registre em
   `renders/<slug>` = `{ items: [{ file, createdAt }] }`. Sem shell, explique isso.

## 2. Fluxo de edição

1. **Sempre antes de editar:** `npm run -s cli -- summary <slug>`. Mostra briefing, fontes, timeline
   com tempos, textos, camadas e as observações já ligadas ao trecho e ao tempo da fonte.
2. Para ver um ponto: `cli frame <slug> <segundos>` (rápido) ou `--camadas` (quadro final com
   camadas). Leia o PNG gerado.
3. Edite o `project.json` (Edit/Write ou um script node curto). Mantenha o JSON válido, indentado
   com 2 espaços.
4. Rode o `summary` de novo para conferir os tempos.
5. Cada observação resolvida: `status: "done"` e `reply` com o que foi feito, em uma frase. Se não
   der, deixe `open` e explique no `reply`.
6. Sugestões próprias viram notas com `author: "claude"`, `status: "open"`. Mudança grande que não
   foi pedida: sugira, não aplique.
7. Vídeo final só quando pedirem: `cli render <slug>` (`--format mp4|gif|png`, `--crf 15|20|28`,
   `--from s --to s`). Ou a pessoa usa Exportar na interface.

Outros comandos: `cli new <nome>`, `cli import <slug> <arquivos…> [--add]`,
`cli silences <slug> <sourceId>`, `cli components`.

## 3. Formato do projeto (resumo)

- `clips` tocam em sequência; `in`/`out` são tempos **do arquivo de origem**. O tempo na timeline é
  calculado (cada trecho começa onde o anterior termina, menos a transição de entrada). Não some à mão:
  use o `summary`.
- `transition` fica no trecho que **entra**: `fade`, `fadeblack`, `fadewhite`, `slideleft`,
  `slideright`, `slideup`, `wipeleft`, `circleopen`, `zoomin`; 0,2 a 0,5 s. Sem ela = corte seco.
- `fit`: `cover` (padrão) ou `contain`. `zoom` ≥ 1; zoom progressivo com `zoomTo` (1 a 3). `volume` 0 a 2.
- `texts[]` e `notes[].time` usam tempo **da timeline**. Quando cortes mudam a timeline, as
  observações não andam sozinhas: use `clipId` e o tempo da fonte do `summary`.
- `layers[]` (estilo Remotion), por cima do vídeo: `kind` `component` (GC Motion: veja
  `cli components`), `text` ou `image`; `track`, `start`/`end`, `transform`, `enter`/`exit`,
  `keyframes`. Detalhes no `CLAUDE.md`.
- IDs curtos e únicos: `c…` trechos, `t…` textos, `l…` camadas, `n…` notas.

## 4. Regras dos anúncios GC

- Verticais de 10 a 35 s para clínicas (odonto, estética) e energia solar, gravados a partir dos
  roteiros do GC Hub. O tom vem do título do roteiro: CASUAL, TÉCNICO ou DIRETO.
- Rosto já no primeiro quadro. Ganchos gravados em 2 ou 3 versões: nomeie "Gancho A/B/C".
- Corte silêncios e respiros longos.
- Nada de promessa de prazo, resultado ou condição de pagamento em texto na tela; avise se a fala
  tiver isso.
- CTA no fim: "Clica no botão… fala com a [CRC]".
- B-roll ilustrativo é sempre ilustração, nunca paciente real.

## 5. Ao terminar

Diga em poucas linhas o que mudou na timeline (trechos, tempos, observações respondidas), onde a
pessoa vê (interface local ou link da página) e, se renderizou, o caminho do arquivo.
