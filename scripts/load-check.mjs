/**
 * Loads the built site the way a phone meets it: nothing cached, a slowed processor, a slow connection.
 * Fails when the page freezes or the room takes too long. Usage: npm run check:load [-- https://site/]
 */
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { preview } from 'vite';

const SLOWDOWN = 6, MEGABITS = 10;
const LIMITS = { controls: 6_000, longestFreeze: 3_000, room: 22_000, frame: 50 };

const executablePath = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
if (!executablePath) throw new Error('Chrome not found. Set CHROME to its path.');
const server = process.argv[2] ? null : await preview({ preview: { port: 5189 } });
const url = process.argv[2] ?? server.resolvedUrls.local[0];

const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--enable-gpu', '--disable-gpu-shader-disk-cache'], defaultViewport: { width: 390, height: 760, deviceScaleFactor: 3, isMobile: true, hasTouch: true } });
let failed = false;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setCacheEnabled(false);
  await page.emulateCPUThrottling(SLOWDOWN);
  await page.emulateNetworkConditions({ download: MEGABITS * 125_000, upload: 500_000, latency: 80 });
  await page.evaluateOnNewDocument(() => {
    const seen = (window.__load = { longestFreeze: 0, frames: [] });
    new PerformanceObserver((list) => { for (const e of list.getEntries()) seen.longestFreeze = Math.max(seen.longestFreeze, e.duration); }).observe({ entryTypes: ['longtask'] });
    let last = 0;
    const tick = (now) => {
      if (!seen.controls && document.querySelector('.dock button')) seen.controls = performance.now();
      if (!seen.room && document.querySelector('.curtain.open')) seen.room = performance.now();
      if (seen.room && now > seen.room + 500) seen.frames.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__load.frames.length > 60', { timeout: 60_000, polling: 500 });
  const result = await page.evaluate(() => { const { frames, ...rest } = window.__load; return { ...rest, frame: frames.sort((a, b) => a - b)[frames.length >> 1] }; });
  for (const [name, limit] of Object.entries(LIMITS)) {
    const bad = !(result[name] <= limit);
    failed ||= bad;
    console.log(`${bad ? 'FAIL' : 'ok  '} ${name.padEnd(14)} ${Math.round(result[name])} ms (limit ${limit})`);
  }
  if (errors.length) { failed = true; console.log('FAIL errors', errors); }
} finally {
  await browser.close();
  await server?.close();
}
process.exit(failed ? 1 : 0);
