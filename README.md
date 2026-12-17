# IA Moviemate

Editor de vídeo local para anúncios verticais, feito para editar **junto com o Claude**:
você marca cortes, nomeia trechos, escolhe transições e deixa observações na timeline; o Claude lê
o mesmo projeto (`projects/<slug>/project.json`), aplica e responde nas observações.

## Requisitos

- Node.js 20+
- FFmpeg no PATH (`ffmpeg` e `ffprobe`)
- Para renderizar camadas e componentes: Playwright com Chromium (`npm i -D playwright && npx playwright install chromium`)

## Uso

```bash
npm install
npm run dev          # abre em http://localhost:5173
```

1. Crie um projeto e arraste os vídeos brutos.
2. Clique no **＋** de cada vídeo para pô-lo na timeline.
3. Corte (`S`), apare (`Q`/`W`), nomeie (duplo clique), escolha transições e adicione textos (`T`).
4. Para o que você quer que o Claude faça, deixe uma **observação** (`N`) no ponto exato:
   "tira esse respiro", "gancho B aqui", "legenda nessa fala"…
5. No Claude Code: *"abre o projeto X e aplica as observações"*.
6. **＋ Camada** insere texto animado, imagem ou um componente do GC Motion (frase destaque, número,
   funil, comparativo, CTA final…). No painel: entrada e saída animadas, posição, escala e keyframes.
7. **Exportar**: MP4, GIF ou um quadro PNG; qualidade; vídeo inteiro ou só um trecho. Os pedidos entram
   numa fila (ou `npm run -s cli -- render <slug> --format gif --from 3 --to 8`).

### Atalhos

| Tecla | Ação |
| --- | --- |
| Espaço | tocar / pausar |
| S ou Ctrl+B | cortar no cursor |
| Q / W | aparar início / fim do trecho até o cursor |
| Delete | excluir o selecionado |
| N | nova observação |
| T | novo texto |
| ← → | quadro a quadro (Shift: 1 s) |
| ↑ ↓ | trecho anterior / próximo |
| Ctrl+Z / Ctrl+Shift+Z | desfazer / refazer |

### CLI

```bash
npm run -s cli -- list
npm run -s cli -- new "Réveillon - Clinprime"
npm run -s cli -- import <slug> bruto1.mp4 bruto2.mp4 --add
npm run -s cli -- summary <slug>
npm run -s cli -- silences <slug> <sourceId>
npm run -s cli -- frame <slug> 3.5
npm run -s cli -- render <slug>
```

## Onde rodar

Rode na sua máquina, na mesma pasta em que o Claude Code trabalha (Claude Code no terminal ou no
app desktop). Assim a interface em `localhost:5173` e o Claude enxergam os mesmos arquivos.
Numa sessão do Claude Code na nuvem, o editor roda no container e o Claude consegue usá-lo e
renderizar, mas você não tem como abrir a interface de lá.

## Na VPS (app da GC)

Veja [DEPLOY.md](DEPLOY.md): Docker, login pelo Supabase, HTTPS e o token para o Claude.
`npm run build && npm start` roda o mesmo servidor fora do Docker.

## Plugin para o Claude

`plugin/moviemate` ensina o Claude a abrir o IA Moviemate e fazer as edições nele (em vez de editar
vídeo por fora). Em qualquer projeto do Claude Code:

```
/plugin marketplace add gutogrd/videoeditor
/plugin install moviemate@gc
```

Neste repositório ele já vem ligado (`.claude/settings.json`). Comando: `/moviemate [pedido]`.
