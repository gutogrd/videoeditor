// Render das camadas (texto animado, imagens, componentes do GC Motion) no estilo do Remotion:
// a mesma interface React da prévia é aberta num Chromium sem tela, quadro a quadro, com fundo
// transparente; os quadros viram um vídeo com transparência que o FFmpeg sobrepõe ao corte.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { Project } from '../shared/types';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);

let bundleDir: string | null = null;

/** empacota src/motion/standalone.tsx (React + componentes + fontes) numa página estática */
async function buildPage(): Promise<string> {
  if (bundleDir && fs.existsSync(path.join(bundleDir, 'index.html'))) return bundleDir;
  const esbuild = await import('esbuild');
  const out = path.join(ROOT, '.cache', 'layers-page');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src/motion/standalone.tsx')],
    bundle: true,
    outdir: out,
    entryNames: 'page',
    format: 'iife',
    jsx: 'automatic',
    minify: true,
    loader: { '.png': 'dataurl', '.woff2': 'file', '.woff': 'file' },
    assetNames: 'assets/[name]-[hash]',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
  });
  fs.writeFileSync(
    path.join(out, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="page.css">' +
      '<style>html,body{margin:0;background:transparent;overflow:hidden}#root{position:relative;overflow:hidden}</style></head>' +
      '<body><div id="root"></div><script src="page.js"></script></body></html>',
  );
  bundleDir = out;
  return out;
}

/** há camadas visíveis no projeto? */
export function hasLayers(project: Project) {
  return (project.layers ?? []).some((l) => !l.hidden && l.end > l.start && l.kind !== 'video');
}

/**
 * Gera `outFile` (.mov com transparência) com as camadas entre `from` e `to` (segundos da timeline).
 * Quadros sem camada reaproveitam um PNG transparente, sem abrir o navegador.
 */
export async function renderLayers(
  project: Project,
  dir: string,
  outFile: string,
  { from, to, onProgress, signal }: { from: number; to: number; onProgress?: (p: number) => void; signal?: AbortSignal },
): Promise<void> {
  const { width: W, height: H, fps } = project.format;
  const pageDir = await buildPage();
  // tipos mínimos: o Playwright é opcional e não entra no package.json
  type Page = {
    on: (ev: 'pageerror', fn: (e: unknown) => void) => void;
    goto: (url: string) => Promise<unknown>;
    evaluate: <R, A>(fn: (a: A) => R | Promise<R>, arg: A) => Promise<R>;
    screenshot: (o: object) => Promise<Buffer>;
  };
  let chromium: { launch: () => Promise<{ newPage: (o: object) => Promise<Page>; close: () => Promise<void> }> };
  try {
    ({ chromium } = require('playwright'));
  } catch {
    throw new Error('O render de camadas usa o Playwright: rode "npm i -D playwright && npx playwright install chromium".');
  }
  const browser = await chromium.launch();
  const ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-', '-c:v', 'qtrle', '-pix_fmt', 'argb', outFile]);
  let ffErr = '';
  ff.stderr.on('data', (d) => (ffErr += d));
  const ffDone = new Promise<void>((res, rej) => ff.on('close', (c) => (c === 0 ? res() : rej(new Error('FFmpeg (camadas): ' + ffErr.slice(-800))))));
  const write = (buf: Buffer) => new Promise<void>((res, rej) => (ff.stdin.write(buf, (e) => (e ? rej(e) : res()))));
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(pageDir, 'index.html')).href);
    await page.evaluate(([p, b]: [Project, string]) => window.__setup(p, b), [project, pathToFileURL(dir + path.sep).href] as [Project, string]);
    const shot = () => page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: W, height: H } });
    let empty: Buffer | undefined;
    const f0 = Math.round(from * fps);
    const f1 = Math.max(f0 + 1, Math.round(to * fps));
    for (let f = f0; f < f1; f++) {
      const t = f / fps;
      const any = (project.layers ?? []).some((l) => l.kind !== 'video' && !l.hidden && t >= l.start && t < l.end);
      if (!any) {
        if (!empty) {
          await page.evaluate((tt: number) => window.__frame(tt), -1);
          empty = await shot();
        }
        await write(empty!);
      } else {
        await page.evaluate((tt: number) => window.__frame(tt), t);
        await write(await shot());
      }
      if (errors.length) throw new Error('Erro na página das camadas: ' + errors[0]);
      if (signal?.aborted) throw new Error('cancelado');
      onProgress?.((f - f0 + 1) / (f1 - f0));
    }
    ff.stdin.end();
    await ffDone;
  } catch (e) {
    ff.stdin.destroy();
    ff.kill();
    throw e;
  } finally {
    await browser.close();
  }
}
