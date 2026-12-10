// Gera um MP4 de uma animação HTML que expõe window.render(t) e window.DURATION.
// Uso: node animations/render.cjs <arquivo.html> <saida.mp4> [--fps 30] [--scale 1.5]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');

const [, , input, output, ...rest] = process.argv;
if (!input || !output) {
  console.error('uso: node animations/render.cjs <arquivo.html> <saida.mp4> [--fps 30] [--scale 1.5]');
  process.exit(1);
}
const opt = (name, def) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? Number(rest[i + 1]) : def;
};
const fps = opt('fps', 30);
const scale = opt('scale', 1.5); // 720x1280 × 1,5 = 1080x1920

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: scale });
  await page.addInitScript(() => (window.__frameMode = true));
  await page.goto('file://' + path.resolve(input));
  await page.waitForFunction(() => typeof window.render === 'function');
  const duration = await page.evaluate(() => window.DURATION);
  const frames = Math.round(duration * fps);

  const ff = spawn('ffmpeg', [
    '-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'medium', '-movflags', '+faststart', output,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });

  for (let f = 0; f < frames; f++) {
    await page.evaluate((t) => window.render(t), f / fps);
    const buf = await page.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (f % fps === 0) process.stdout.write(`${Math.round((f / frames) * 100)}% `);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  await browser.close();
  console.log(`\n${output} (${frames} quadros, ${duration}s)`);
})();
