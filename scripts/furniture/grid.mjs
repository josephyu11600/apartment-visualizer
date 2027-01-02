/**
 * A photo, or a part of it enlarged, under a grid numbered in the photo's own pixels, for reading off points.
 * Usage: npm run photo-grid -- photo.jpg out.png [left top width height]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { launch } from './chrome.mjs';

const [photo, out, ...area] = process.argv.slice(2);
if (!photo || !out) { console.error('usage: npm run photo-grid -- <photo> <out.png> [left top width height]'); process.exit(1); }
const type = /\.png$/i.test(photo) ? 'png' : /\.webp$/i.test(photo) ? 'webp' : 'jpeg';
const browser = await launch();
try {
  const page = await browser.newPage();
  const url = await page.evaluate(async (src, [left = 0, top = 0, width, height]) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const w = width ?? image.naturalWidth - left, h = height ?? image.naturalHeight - top, k = 1400 / Math.max(w, h);
    const canvas = Object.assign(document.createElement('canvas'), { width: w * k, height: h * k }), g = canvas.getContext('2d');
    g.drawImage(image, left, top, w, h, 0, 0, w * k, h * k);
    const step = [1, 2, 5, 10, 20, 50, 100, 200].find((s) => s * k >= 45) ?? 500;
    g.font = '600 13px system-ui';
    for (const across of [true, false]) {
      const from = across ? left : top, length = across ? w : h;
      for (let p = Math.ceil(from / step) * step; p < from + length; p += step) {
        const at = (p - from) * k, major = (p / step) % 2 === 0;
        g.strokeStyle = major ? 'rgba(220,0,0,.55)' : 'rgba(220,0,0,.22)';
        g.beginPath();
        if (across) { g.moveTo(at, 0); g.lineTo(at, h * k); } else { g.moveTo(0, at); g.lineTo(w * k, at); }
        g.stroke();
        if (major) { g.lineWidth = 3; g.strokeStyle = '#fff'; const x = across ? at + 3 : 3, y = across ? 14 : at + 14; g.strokeText(p, x, y); g.fillStyle = '#0033cc'; g.fillText(p, x, y); g.lineWidth = 1; }
      }
    }
    return canvas.toDataURL('image/png');
  }, `data:image/${type};base64,${readFileSync(photo).toString('base64')}`, area.map(Number));
  writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
  console.log(`wrote ${out}`);
} finally { await browser.close(); }
