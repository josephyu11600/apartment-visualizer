/**
 * Collects what a model is made from: each product's measurements, materials and photos, in a folder of its own.
 * Usage: npm run ikea -- <output folder> <product link, article number, list link or text file>...
 * A text file can be anything that mentions products, such as a cart copied from the browser.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './chrome.mjs';

const [out, ...inputs] = process.argv.slice(2);
if (!out || !inputs.length) { console.error('usage: npm run ikea -- <output folder> <link, article number, list link or text file>...'); process.exit(1); }

const PRODUCT = /https?:\/\/www\.ikea\.(?:com|cn)\/[a-z]{2}\/[a-z]{2}\/p\/[^\s"'<>?#]+/gi;
/** 304.499.08, and sets as S59305928 or 593.059.28. */
const ARTICLE = /(?<![\d.])(\d{3})\.(\d{3})\.(\d{2})(?![\d.])|(?<![\w-])s?(\d{8})(?![\w-])/gi;
const country = inputs.join(' ').match(/ikea\.com\/([a-z]{2}\/[a-z]{2})\//i)?.[1] ?? 'us/en';
const digits = (url) => url.match(/(\d{8})\/?$/)?.[1];

const wanted = new Map();
const want = (url) => wanted.set(digits(url) ?? url, url.replace(/\/?$/, '/'));
function gather(text) {
  const before = wanted.size;
  for (const url of text.match(PRODUCT) ?? []) want(url);
  for (const m of text.replace(PRODUCT, ' ').matchAll(ARTICLE)) { const n = m[4] ?? m[1] + m[2] + m[3]; if (!wanted.has(n)) want(`https://www.ikea.com/${country}/p/-${n}/`); }
  return wanted.size - before;
}
for (const input of inputs) {
  if (existsSync(input)) { if (!gather(readFileSync(input, 'utf8'))) console.log(`no products found in ${input}`); continue; }
  if (gather(input) || !/^https?:/.test(input)) continue;
  // A shared list or another page: open it as a visitor would and say what it shows. Such pages also advertise other things,
  // so which ones to collect is for the user to say.
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto(input, { waitUntil: 'networkidle2', timeout: 45_000 }).catch(() => {});
    const found = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href*="/p/"]')].map((a) => a.href.split(/[?#]/)[0]))].filter((u) => /\d{8}\/?$/.test(u)));
    console.log(found.length ? `${input} shows these; pass the ones wanted:\n  ${found.join('\n  ')}` : `no products visible on ${input}. A cart only shows in its owner's browser: copy its text into a file and pass that`);
  } finally { await browser.close(); }
}
if (!wanted.size) process.exit(1);

const entities = { '&quot;': '"', '&amp;': '&', '&#x27;': "'", '&#39;': "'", '&nbsp;': ' ', '&lt;': '<', '&gt;': '>' };
const plain = (html) => html.replace(/<[^>]+>/g, '|').replace(/&[#\w]+;/g, (e) => entities[e] ?? ' ').replace(/[\s\u00a0]+/g, ' ').replace(/(\| *)+/g, '| ').trim();
const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
/** '26 3/4 "' and '68 cm' alike, to centimetres. IKEA designs in whole centimetres, so inches are rounded back to those. */
function centimetres(text) {
  const t = text.replace(/[½¼¾⅛⅜⅝⅞]/g, (f) => ` ${FRACTIONS[f]}`);
  const m = t.match(/(\d+(?:[.,]\d+)?)?(?:\s*(\d+)\/(\d+)|\s+(0\.\d+))?\s*(cm|mm|m\b|"|″|')/);
  if (!m) return undefined;
  const value = Number((m[1] ?? '0').replace(',', '.')) + (m[2] ? Number(m[2]) / Number(m[3]) : 0) + Number(m[4] ?? 0);
  return { cm: value, mm: value / 10, m: value * 100, "'": value * 30.48 }[m[5]] ?? (value * 2.54 > 4 ? Math.round(value * 2.54) : Math.round(value * 25.4) / 10);
}

let failed = false;
for (const [number, url] of wanted) {
  const response = await fetch(url, { headers: { 'accept-language': 'en' } });
  const html = await response.text();
  const product = [...html.matchAll(/<script[^>]*ld\+json[^>]*>(.*?)<\/script>/gs)].map((m) => { try { return JSON.parse(m[1]); } catch { return {}; } }).find((d) => d['@type'] === 'Product');
  if (!response.ok || !product) { failed = true; console.log(`${number}: no product at ${url} (it may be discontinued, or sold in another country)`); continue; }
  const measurements = {};
  for (const m of html.matchAll(/measurement-name">(.*?)<\/span>.*?measurement-value">(.*?)<\/span>/gs)) {
    const name = plain(m[1]).replace(/[|:]/g, '').trim(), value = plain(m[2]).replace(/\|/g, '').trim();
    measurements[name] ??= { stated: value, cm: centimetres(value) };
  }
  const text = plain(html.replace(/<(script|style)\b.*?<\/\1>/gs, '')), at = text.indexOf('| Material| ');
  const materials = at < 0 ? undefined : text.slice(at + 2, at + 900).split(/\| (?:Care|Assembly|Safety|Packaging)\|/)[0];
  const folder = join(out, response.url.split('/p/')[1]?.replace(/\/.*$/, '') || number);
  mkdirSync(folder, { recursive: true });
  const photos = [];
  for (const [i, image] of (product.image ?? []).entries()) {
    const src = image.contentUrl ?? image, file = `photo-${i + 1}.jpg`;
    const tag = html.match(new RegExp(`<img alt="([^"]*)" src="${src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    const picture = await fetch(`${src}?f=xl`);
    if (!picture.ok) continue;
    writeFileSync(join(folder, file), Buffer.from(await picture.arrayBuffer()));
    photos.push({ file, shows: tag ? plain(tag[1]) : undefined });
  }
  const record = { name: plain(product.name), article: product.mpn, url: response.url, colour: product.color, category: product.category && plain(product.category), description: product.description && plain(product.description), measurements, materials, photos };
  writeFileSync(join(folder, 'product.json'), JSON.stringify(record, null, 2));
  console.log(`${record.name} → ${folder}\n  ${Object.entries(measurements).map(([k, v]) => `${k} ${v.cm ?? v.stated}`).join(', ') || 'no measurements listed: read the drawing'}; ${photos.length} photos`);
}
process.exit(failed ? 1 : 0);
