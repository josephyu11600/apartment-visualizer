/**
 * Draws an apartment file as a labelled floor plan, to compare with the source and to show to whoever knows the place.
 * Usage: npm run plan -- file.json out.png   (or out.svg, which needs no Chrome)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { polygonArea, resolveWall } from '../src/apartment/geometry.ts';
import type { Vec2 } from '../src/apartment/schema.ts';
import { parseApartment } from '../src/apartment/validate.ts';

const [file, out] = process.argv.slice(2);
if (!file || !out || !/\.(svg|png)$/.test(out)) {
  console.error('usage: npm run plan -- <file.json> <out.png|out.svg>');
  process.exit(1);
}
const { apartment, errors } = parseApartment(JSON.parse(readFileSync(file, 'utf8')));
if (!apartment) {
  console.error(`fix these first (npm run validate):\n${errors.join('\n')}`);
  process.exit(1);
}

const SCALE = 100; // pixels per metre
const PAD = 0.9;
const points = [...apartment.walls.flatMap((w) => [w.start, w.end]), ...apartment.rooms.flatMap((r) => r.polygon)];
const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
const x0 = Math.min(...xs) - PAD, z0 = Math.min(...zs) - PAD;
const width = Math.ceil((Math.max(...xs) + PAD - x0) * SCALE), height = Math.ceil((Math.max(...zs) + PAD - z0) * SCALE);
const at = ([x, z]: Vec2) => `${((x - x0) * SCALE).toFixed(1)},${((z - z0) * SCALE).toFixed(1)}`;
const xy = (p: Vec2) => { const [x, y] = at(p).split(','); return `x="${x}" y="${y}"`; };
const line = (a: Vec2, b: Vec2, style: string) => `<polyline points="${at(a)} ${at(b)}" fill="none" ${style}/>`;
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (p: Vec2, s: string, size = 13, color = '#222') => `<text ${xy(p)} font-size="${size}" fill="${color}" text-anchor="middle" dominant-baseline="middle" paint-order="stroke" stroke="#fff" stroke-width="3">${escape(s)}</text>`;
const feet = (m: number) => { const inches = Math.round(m / 0.0254); return `${Math.floor(inches / 12)}'${inches % 12}"`; };

const shapes: string[] = [], labels: string[] = [];
for (const r of apartment.rooms) shapes.push(`<polygon points="${r.polygon.map(at).join(' ')}" fill="${r.outdoor ? '#dfeadb' : '#f3ecdf'}" stroke="#d8cdb8"/>`);
for (const f of apartment.fixtures) {
  const [w, , d] = f.size;
  const [cx, cy] = at(f.position).split(',');
  // The thick edge is the front.
  shapes.push(`<g transform="translate(${cx} ${cy}) rotate(${f.rotation})"><rect x="${(-w / 2) * SCALE}" y="${(-d / 2) * SCALE}" width="${w * SCALE}" height="${d * SCALE}" fill="#cfd8e3" fill-opacity=".7" stroke="#7a8796"/><path d="M${(-w / 2) * SCALE} ${(d / 2) * SCALE}h${w * SCALE}" stroke="#4a5568" stroke-width="3"/></g>`);
  labels.push(text(f.position, f.name ?? f.type, 9, '#4a5568'));
}
for (const wall of apartment.walls) {
  const { dir, length, thickness, normalLeft } = resolveWall(wall, apartment);
  const along = (s: number, off = 0): Vec2 => [wall.start[0] + dir[0] * s + normalLeft[0] * off, wall.start[1] + dir[1] * s + normalLeft[1] * off];
  const t = thickness * SCALE;
  shapes.push(line(wall.start, wall.end, `stroke="${wall.exterior ? '#333' : '#777'}" stroke-width="${t}" stroke-linecap="square"`));
  for (const o of wall.openings) {
    const a = along(o.offset), b = along(o.offset + o.width);
    shapes.push(line(a, b, `stroke="#fff" stroke-width="${t + 1}"`));
    if (o.type === 'window' || o.type === 'glass-door') shapes.push(line(a, b, `stroke="#2b8ac6" stroke-width="${Math.max(4, t / 3)}"`));
    else if (o.type === 'door' && (o.style === 'panel' || o.style === 'flat' || o.style === 'louver')) {
      // Always drawn open, so the hinge and swing can be checked.
      const side = o.swing === 'left' ? 1 : -1;
      const hinge = o.hinge === 'start' ? o.offset : o.offset + o.width;
      const tip = along(hinge, side * o.width), latch = o.hinge === 'start' ? b : a;
      const sweep = (o.hinge === 'start') === (side > 0) ? 1 : 0;
      shapes.push(line(along(hinge), tip, 'stroke="#b5562f" stroke-width="3"'));
      shapes.push(`<path d="M${at(tip)} A${o.width * SCALE} ${o.width * SCALE} 0 0 ${sweep} ${at(latch)}" fill="none" stroke="#b5562f" stroke-dasharray="4 4"/>`);
    } else if (o.type === 'door') shapes.push(line(a, b, 'stroke="#b5562f" stroke-width="4" stroke-dasharray="14 4"'));
    labels.push(text(along(o.offset + o.width / 2, -(thickness / 2 + 0.1)), `${o.id} ${o.width.toFixed(2)}`, 9, '#1f6391'));
  }
  if (length > 0.6) labels.push(text(along(length / 2, thickness / 2 + 0.12), `${wall.id} ${length.toFixed(2)}`, 10, '#555'));
}
for (const c of apartment.scaleChecks) {
  const measured = Math.hypot(c.to[0] - c.from[0], c.to[1] - c.from[1]);
  const color = Math.abs(measured - c.expected) > c.tolerance ? '#d22' : '#2a8a3e';
  shapes.push(line(c.from, c.to, `stroke="${color}" stroke-width="1.5" stroke-dasharray="6 4"`));
  labels.push(text([c.from[0] * 0.7 + c.to[0] * 0.3, c.from[1] * 0.7 + c.to[1] * 0.3], `${c.label}: ${measured.toFixed(2)} m (${feet(measured)})`, 10, color));
}
for (const r of apartment.rooms) {
  const middle: Vec2 = [r.polygon.reduce((s, p) => s + p[0], 0) / r.polygon.length, r.polygon.reduce((s, p) => s + p[1], 0) / r.polygon.length];
  labels.push(text(middle, `${r.name} · ${polygonArea(r.polygon).toFixed(1)} m²`, 15));
}
for (const v of apartment.viewpoints) {
  const d = Math.hypot(v.lookAt[0] - v.position[0], v.lookAt[1] - v.position[1]) || 1;
  const tip: Vec2 = [v.position[0] + ((v.lookAt[0] - v.position[0]) / d) * 0.4, v.position[1] + ((v.lookAt[1] - v.position[1]) / d) * 0.4];
  const [cx, cy] = at(v.position).split(',');
  shapes.push(`<circle cx="${cx}" cy="${cy}" r="5" fill="#8b3fc7"/>`, line(v.position, tip, 'stroke="#8b3fc7" stroke-width="2"'));
}
// North, and a one-metre bar.
shapes.push(`<g transform="translate(${width - 34} 36) rotate(${-apartment.site.northOffset})"><path d="M0 -22L7 8L0 3L-7 8Z" fill="#c0392b"/><text y="22" font-size="12" text-anchor="middle">N</text></g>`);
shapes.push(`<path d="M20 ${height - 20}h${SCALE}" stroke="#222" stroke-width="3"/><text x="${20 + SCALE / 2}" y="${height - 28}" font-size="11" text-anchor="middle">1 m</text>`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="system-ui, sans-serif"><rect width="100%" height="100%" fill="#fff"/>${shapes.join('')}${labels.join('')}</svg>`;
if (out.endsWith('.svg')) writeFileSync(out, svg);
else {
  const chrome = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/opt/pw-browsers/chromium'].find((p) => p && existsSync(p));
  if (!chrome) throw new Error('Chrome not found. Set CHROME to its path, or write an .svg instead.');
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'], defaultViewport: { width, height, deviceScaleFactor: 2 } });
  try {
    const page = await browser.newPage();
    await page.setContent(`<body style="margin:0">${svg}</body>`);
    await page.screenshot({ path: out as `${string}.png` });
  } finally { await browser.close(); }
}
console.log(`wrote ${out}`);
