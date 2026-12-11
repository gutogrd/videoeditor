# Plugin moviemate

Faz o Claude entender que pedidos de edição de vídeo vão para o **IA Moviemate**: ele abre o editor
(local ou a página na lateral), lê o `summary`, edita o projeto e responde as observações.

## Instalar no Claude Code

```
/plugin marketplace add gutogrd/videoeditor
/plugin install moviemate@gc
```

Depois é só pedir ("edita o anúncio da Clinprime", "aplica as observações") ou usar `/moviemate`.

## Conteúdo

- `skills/moviemate/SKILL.md`: quando usar, como abrir (local ou página), fluxo, formato e regras GC.
- `commands/moviemate.md`: comando `/moviemate [pedido]`.
