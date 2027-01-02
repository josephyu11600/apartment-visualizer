/**
 * Builds a furniture model into a .glb the app can import, and pictures to judge it by.
 * Usage: npm run model -- path/to/piece.ts [output folder]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launch } from './chrome.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !existsSync(input)) { console.error('usage: npm run model -- <piece.ts> [output folder]'); process.exit(1); }
const source = resolve(input), out = resolve(output ?? dirname(source)), name = basename(source, extname(source));
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const server = await createServer({ root, logLevel: 'error', server: { port: 5190, strictPort: false, hmr: false, watch: null, fs: { allow: [root, dirname(source)] } } });
await server.listen();
const browser = await launch();
let failed = false;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) console.error(m.text()); });
  await page.goto(`${server.resolvedUrls.local[0]}scripts/furniture/studio.html`);
  await page.waitForFunction('window.ready', { timeout: 25_000 });
  const url = `/@fs${source.startsWith('/') ? '' : '/'}${source.replaceAll('\\', '/')}`;
  const files = await page.evaluate(async (u) => ((await import(u)).default.photos ?? []).filter((p) => p.points.length).map((p) => p.photo), url);
  const photos = files.map((f) => {
    const type = { '.png': 'png', '.webp': 'webp' }[extname(f).toLowerCase()] ?? 'jpeg';
    return `data:image/${type};base64,${readFileSync(resolve(dirname(source), f)).toString('base64')}`;
  });
  if (!photos.length) console.log('no points marked on a photo yet, so there is nothing to compare with');
  const result = await page.evaluate((u, p) => window.runModel(u, p), url, photos);
  mkdirSync(out, { recursive: true });
  const save = (file, data) => { writeFileSync(join(out, file), Buffer.from(data.includes(',') ? data.split(',')[1] : data, 'base64')); console.log(`wrote ${join(out, file)}`); };
  save(`${name}.glb`, result.glb);
  save(`${name}-views.png`, result.views);
  result.compare.forEach((c, i) => {
    save(`${name}-compare-${i + 1}.png`, c.picture);
    console.log(`  photo ${i + 1}: points miss by ${c.fit.miss.toFixed(2)}% of the picture (under 1% is good); each, in pixels: ${c.fit.errors.map((e) => e.toFixed(0)).join(' ')}`);
    for (const q of c.colours) console.log(`  ${q.name}: photo ${q.photo}, model ${q.model}; its colour needs × ${q.factor.map((v) => v.toFixed(2)).join(' ')} in linear light`);
    for (const t of c.traces) console.log(`  ${t.name} [x, y, z]: ${t.points.map((q) => `[${q.map((v) => v.toFixed(3)).join(', ')}]`).join(' ')}`);
  });
  for (const [what, metres] of Object.entries(result.sizes)) console.log(`  ${what} = ${metres.toFixed(3)} m`);
  const { size, triangles, megabytes, materials } = result.report;
  console.log(`${size[0]} × ${size[2]} × ${size[1]} cm (W × D × H), ${Math.round(triangles)} triangles, ${materials} materials, ${megabytes} MB`);
  for (const p of result.problems) { failed = true; console.log(`PROBLEM  ${p}`); }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
