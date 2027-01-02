import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

/** Headless Chrome, wherever this computer keeps it. */
export function launch(options = {}) {
  const executablePath = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/opt/pw-browsers/chromium'].find((p) => p && existsSync(p));
  if (!executablePath) throw new Error('Chrome not found. Set CHROME to its path.');
  return puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], protocolTimeout: 300_000, ...options });
}
