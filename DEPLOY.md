# IA Moviemate na VPS

O Moviemate roda num container Docker com tudo o que precisa: interface, API, FFmpeg e o Chromium que
desenha as camadas. O login usa o **Supabase da VPS**: quem tem conta lá (e está liberado) entra.
Projetos, vídeos brutos e renders ficam num volume do Docker (`/data`).

## 1. Preparar

- Um subdomínio apontando para a VPS (ex.: `moviemate.seudominio.com.br`).
- Docker e Docker Compose na VPS.
- Do Supabase: o endereço (`SUPABASE_URL`) e a chave **anon** (`SUPABASE_ANON_KEY`).
  No Supabase self-hosted, a chave está como `ANON_KEY` no `.env` do Supabase.

## 2. Instalar

```bash
git clone https://github.com/gutogrd/videoeditor.git moviemate
cd moviemate
cp .env.example .env
nano .env            # preencha SUPABASE_URL, SUPABASE_ANON_KEY e o resto
docker compose up -d --build
docker compose logs -f moviemate   # deve mostrar "login ligado"
```

O app fica em `http://127.0.0.1:3000` dentro da VPS. A primeira montagem leva alguns minutos (baixa
FFmpeg e Chromium).

## 3. Publicar com HTTPS

Aponte o proxy reverso que a VPS já usa para `127.0.0.1:3000`. Deixe o upload sem limite de tamanho
(vídeos brutos passam de 1 GB) e sem buffer, para a barra de progresso e os avisos ao vivo funcionarem.

Caddy:

```
moviemate.seudominio.com.br {
  request_body { max_size 4GB }
  reverse_proxy 127.0.0.1:3000 { flush_interval -1 }
}
```

Nginx:

```nginx
server {
  server_name moviemate.seudominio.com.br;
  client_max_body_size 4g;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 3600s;
  }
}
```

Easypanel ou Coolify: crie um app a partir deste repositório (Dockerfile), porta 3000, cole as
variáveis do `.env` e monte um volume persistente em `/data`.

## 4. Usuários

- Crie as contas no Supabase (Studio > Authentication > Users > Add user) ou use as que já existem
  (as mesmas do Pixelmate, se ele usar o mesmo Supabase).
- `MOVIEMATE_ALLOWED_EMAILS` limita quem entra: `guto@gc.com.br,junin@gc.com.br` ou `@gc.com.br`.
- Se o Supabase aceita cadastro aberto, desligue (`DISABLE_SIGNUP=true` no Supabase) ou use a lista acima.

## 5. Claude e automações

Para o Claude (ou o n8n) editar os projetos da VPS sem login, gere um token por integração
(`openssl rand -hex 24`), coloque em `MOVIEMATE_API_TOKENS` e reinicie (`docker compose up -d`).
Pedidos com `Authorization: Bearer <token>`:

| Pedido | O que faz |
| --- | --- |
| `GET /api/projects` | lista os projetos |
| `POST /api/projects` `{"name"}` | cria um projeto |
| `GET /api/projects/<slug>/summary` | resumo legível (timeline, textos, camadas, observações) |
| `GET /api/projects/<slug>` / `PUT` | lê / grava o `project.json` inteiro |
| `POST /api/projects/<slug>/upload?name=x.mp4` | envia um vídeo ou imagem (corpo = arquivo) |
| `GET /api/projects/<slug>/frame?t=3.5[&camadas]` | PNG daquele ponto |
| `POST /api/projects/<slug>/render` `{"format","crf","from","to"}` | entra na fila de render |
| `GET /api/queue` | fila e progresso |
| `GET /api/projects/<slug>/renders` · `GET /files/<slug>/renders/<arquivo>` | baixa os renders |

Quem estiver com o editor aberto vê a mudança na hora ("Projeto atualizado pelo Claude").
O plugin `plugin/moviemate` já sabe usar essa API (variáveis `MOVIEMATE_URL` e `MOVIEMATE_TOKEN`).

## 6. Atualizar, backup

```bash
git pull && docker compose up -d --build
# backup dos projetos (vídeos e renders incluídos)
docker run --rm -v moviemate_moviemate-data:/data -v "$PWD":/b alpine tar czf /b/moviemate-$(date +%F).tgz -C /data .
```
