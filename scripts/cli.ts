// CLI do editor. Uso: npm run cli -- <comando> [args]
// Pensada para o Claude operar o projeto sem abrir a interface.
import fs from 'node:fs';
import path from 'node:path';
import { addSource, createProject, detectSilences, listProjects, projectDir, readProject, run, writeProject } from '../server/store';
import { renderProject, type RenderOptions } from '../server/render';
import { COMPONENTS } from '../src/motion/components';
import { fmtTime, layout, locate, totalDuration } from '../shared/timeline';
import { uid } from '../shared/types';

const [cmd, ...rest] = process.argv.slice(2);
const flags: Record<string, string> = {};
const pos: string[] = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) {
    const k = rest[i].slice(2);
    const v = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : 'true';
    flags[k] = v;
  } else pos.push(rest[i]);
}

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const t = (x: number) => fmtTime(x, true);

async function main() {
  switch (cmd) {
    case 'list': {
      const ps = listProjects();
      if (!ps.length) console.log('(nenhum projeto)');
      for (const p of ps) console.log(`${p.slug}\t${p.name}\t${p.clips} trechos\t${p.openNotes} observações abertas`);
      break;
    }

    case 'new': {
      const name = pos.join(' ') || die('uso: new <nome do projeto>');
      const slug = createProject(name, flags.slug);
      console.log(slug);
      break;
    }

    case 'import': {
      // import <slug> <arquivos...> [--add]  copia para media/ e registra as fontes
      const [slug, ...files] = pos;
      if (!slug || !files.length) die('uso: import <slug> <arquivo...> [--add]');
      const media = path.join(projectDir(slug), 'media');
      fs.mkdirSync(media, { recursive: true });
      for (const f of files) {
        const name = path.basename(f).replace(/[^a-zA-Z0-9._-]+/g, '_');
        const dest = path.join(media, name);
        if (path.resolve(f) !== dest) fs.copyFileSync(f, dest);
        const src = await addSource(slug, name);
        if (flags.add && src.kind !== 'image') {
          const p = readProject(slug);
          p.clips.push({ id: uid('c'), sourceId: src.id, in: 0, out: src.duration, name: src.label });
          writeProject(slug, p);
        }
        console.log(`${src.id}\t${src.file}\t${src.duration.toFixed(2)}s\t${src.width}x${src.height}\t${src.hasAudio ? 'com áudio' : 'sem áudio'}`);
      }
      break;
    }

    case 'summary': {
      // resumo legível da edição: o primeiro comando a rodar ao abrir um projeto
      const slug = pos[0] ?? die('uso: summary <slug>');
      const p = readProject(slug);
      const L = layout(p);
      console.log(`# ${p.name}  (${slug})`);
      console.log(`Formato: ${p.format.width}x${p.format.height} @${p.format.fps}fps · Duração: ${t(totalDuration(p))}`);
      if (p.brief) console.log(`\nBriefing:\n${p.brief}`);
      console.log(`\nFontes:`);
      for (const s of p.sources) console.log(`  ${s.id}  ${s.label}  (${s.file}, ${s.duration.toFixed(2)}s, ${s.width}x${s.height}${s.hasAudio ? '' : ', sem áudio'})`);
      console.log(`\nTimeline:`);
      for (const pc of L) {
        const c = pc.clip;
        const src = p.sources.find((s) => s.id === c.sourceId);
        const tr = c.transition && c.transition.type !== 'cut' ? ` ← ${c.transition.type} ${pc.transitionIn.toFixed(2)}s` : '';
        const extra = [c.fit === 'contain' ? 'contain' : '', c.zoomTo !== undefined ? `zoom ${Math.round((c.zoom ?? 1) * 100)}%→${Math.round(c.zoomTo * 100)}%` : c.zoom && c.zoom !== 1 ? `zoom ${c.zoom}` : '', c.volume !== undefined && c.volume !== 1 ? `vol ${c.volume}` : '']
          .filter(Boolean)
          .join(', ');
        console.log(
          `  ${String(pc.index + 1).padStart(2)}. [${t(pc.start)} → ${t(pc.end)}] ${c.id} "${c.name ?? ''}"  ${src?.label ?? c.sourceId} ${c.in.toFixed(2)}–${c.out.toFixed(2)}${tr}${extra ? ` (${extra})` : ''}`,
        );
      }
      if (p.texts.length) {
        console.log(`\nTextos:`);
        for (const x of p.texts) console.log(`  ${x.id} [${t(x.start)} → ${t(x.end)}] ${x.position} ${x.size}px: ${JSON.stringify(x.text)}`);
      }
      if (p.layers?.length) {
        console.log(`\nCamadas (faixa maior fica por cima):`);
        for (const l of [...p.layers].sort((a, b) => b.track - a.track || a.start - b.start)) {
          const what = l.kind === 'component' ? `${l.component} ${JSON.stringify(l.props)}` : l.kind === 'text' ? `texto ${JSON.stringify(l.text)}` : `imagem ${l.sourceId}`;
          const anim = [l.enter ? `entra ${l.enter.anim} ${l.enter.duration}s` : '', l.exit ? `sai ${l.exit.anim} ${l.exit.duration}s` : '', l.keyframes?.length ? `${l.keyframes.length} keyframes` : '', l.hidden ? 'oculta' : '']
            .filter(Boolean)
            .join(', ');
          console.log(`  ${l.id} faixa ${l.track} [${t(l.start)} → ${t(l.end)}] "${l.name ?? ''}" ${what}${anim ? ` (${anim})` : ''}`);
        }
      }
      const open = p.notes.filter((x) => x.status === 'open');
      console.log(`\nObservações (${open.length} abertas de ${p.notes.length}):`);
      for (const x of [...p.notes].sort((a, b) => a.time - b.time)) {
        const at = locate(L, x.time);
        const where = at ? ` (trecho ${at.placed.index + 1} "${at.placed.clip.name ?? ''}", fonte ${at.sourceTime.toFixed(2)}s)` : '';
        console.log(`  ${x.status === 'open' ? '[ ]' : '[x]'} ${x.id} @${t(x.time)}${x.end !== undefined ? `–${t(x.end)}` : ''}${where} ${x.author}: ${x.text}${x.reply ? `\n      ↳ ${x.reply}` : ''}`);
      }
      break;
    }

    case 'silences': {
      // silences <slug> <sourceId> [--noise -35] [--min 0.4]
      const [slug, sourceId] = pos;
      if (!slug || !sourceId) die('uso: silences <slug> <sourceId> [--noise -35] [--min 0.4]');
      const p = readProject(slug);
      const src = p.sources.find((s) => s.id === sourceId) ?? die('fonte não encontrada');
      const sil = await detectSilences(path.join(projectDir(slug), src.file), {
        noise: flags.noise ? Number(flags.noise) : undefined,
        min: flags.min ? Number(flags.min) : undefined,
      });
      for (const s of sil) console.log(`${s.start.toFixed(2)}\t${s.end.toFixed(2)}\t(${(s.end - s.start).toFixed(2)}s)`);
      break;
    }

    case 'frame': {
      // frame <slug> <tempo na timeline> → PNG do quadro, para o Claude "ver" o ponto
      const [slug, time] = pos;
      if (!slug || time === undefined) die('uso: frame <slug> <segundos> [--camadas]');
      const p = readProject(slug);
      if (flags.camadas) {
        // quadro final de verdade (cortes, zoom, textos e camadas), pelo mesmo render do MP4
        const out = path.join(projectDir(slug), 'frames', `t${Number(time).toFixed(2)}-final.png`);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        await renderProject(p, projectDir(slug), out, () => {}, { format: 'png', from: Number(time) });
        console.log(out);
        break;
      }
      const at = locate(layout(p), Number(time)) ?? die('timeline vazia');
      const src = p.sources.find((s) => s.id === at.placed.clip.sourceId)!;
      const out = path.join(projectDir(slug), 'frames', `t${Number(time).toFixed(2)}.png`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const r = await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(at.sourceTime), '-i', path.join(projectDir(slug), src.file), '-frames:v', '1', '-vf', `scale=${flags.width ?? 480}:-2`, out]);
      if (r.code !== 0) die(r.stderr);
      console.log(out);
      break;
    }

    case 'render': {
      const slug = pos[0] ?? die('uso: render <slug> [--format mp4|gif|png] [--crf 20] [--from s] [--to s] [--out arquivo]');
      const p = readProject(slug);
      const opts: RenderOptions = {
        format: (flags.format as RenderOptions['format']) ?? 'mp4',
        crf: flags.crf ? Number(flags.crf) : undefined,
        from: flags.from ? Number(flags.from) : undefined,
        to: flags.to ? Number(flags.to) : undefined,
      };
      if (!['mp4', 'gif', 'png'].includes(opts.format!)) die('--format deve ser mp4, gif ou png');
      const out = flags.out ? path.resolve(flags.out) : path.join(projectDir(slug), 'renders', `${slug}.${opts.format}`);
      let last = -1;
      await renderProject(p, projectDir(slug), out, (x) => {
        const pct = Math.floor(x * 10) * 10;
        if (pct !== last) process.stdout.write(`${pct}% `);
        last = pct;
      }, opts);
      console.log(`\n${out}`);
      break;
    }

    case 'components': {
      // componentes do GC Motion que viram camadas (kind: "component")
      for (const c of COMPONENTS) {
        console.log(`\n${c.name}  (${c.group}, ${c.duration}s) ${c.description}`);
        for (const f of c.fields) console.log(`  ${f.key}: ${f.type}${f.options ? ` [${f.options.map((o) => o.value).join('|')}]` : ''}  ${f.label}${f.hint ? ` · ${f.hint}` : ''}`);
        console.log(`  exemplo: ${JSON.stringify(c.defaults)}`);
      }
      break;
    }

    default:
      console.log(`Comandos:
  list                                   lista os projetos
  new <nome> [--slug x]                  cria um projeto
  import <slug> <arquivos...> [--add]    copia mídia para o projeto (--add coloca na timeline)
  summary <slug>                         resumo legível: timeline, textos e observações
  silences <slug> <sourceId>             lista os silêncios de uma fonte
  frame <slug> <segundos> [--camadas]    exporta o quadro desse ponto (PNG); --camadas = quadro final com camadas
  components                             lista os componentes do GC Motion e seus campos
  render <slug> [--format mp4|gif|png] [--crf 15|20|28] [--from s] [--to s] [--out arquivo]
                                         renderiza o vídeo final (ou um trecho, GIF ou um quadro)`);
  }
}

main().catch((e) => die(String(e?.message ?? e)));
