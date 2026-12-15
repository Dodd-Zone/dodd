#!/usr/bin/env node
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const PORT = process.env.PORT || 38472;
const URL_ = `http://localhost:${PORT}/`;
const OUT_DIR = path.resolve(__dirname, '..', 'screenshots');
const CHROME_PATHS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

function findChrome() {
  for (const p of CHROME_PATHS) if (fs.existsSync(p)) return p;
  throw new Error('Chrome not found. Set CHROME_PATH env var.');
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: 'new',
    defaultViewport: { width: 1440, height: 900 },
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();

  const shots = [
    { name: '01-overview-default', setup: async () => {
      await page.goto(URL_, { waitUntil: 'networkidle0' });
      await new Promise(r => setTimeout(r, 500));
    }},
    { name: '02-report-selected', setup: async () => {
      await page.evaluate(() => { document.querySelector('#list .card')?.click(); });
      await new Promise(r => setTimeout(r, 700));
    }},
    { name: '03-mission-selected', setup: async () => {
      await page.evaluate(() => {
        const m = [...document.querySelectorAll('#list .card')]
          .find(c => c.dataset.id?.startsWith('missions/'));
        if (m) m.click();
      });
      await new Promise(r => setTimeout(r, 700));
    }},
    { name: '04-capture-modal', setup: async () => {
      await page.keyboard.press('n');
      await new Promise(r => setTimeout(r, 500));
    }},
    { name: '05-palette-open', setup: async () => {
      await page.keyboard.press('Escape');
      await new Promise(r => setTimeout(r, 200));
      await page.keyboard.down('Control');
      await page.keyboard.press('k');
      await page.keyboard.up('Control');
      await new Promise(r => setTimeout(r, 500));
    }},
  ];

  for (const s of shots) {
    await s.setup();
    const out = path.join(OUT_DIR, `${s.name}.png`);
    await page.screenshot({ path: out, type: 'png' });
    console.log(`saved ${out}`);
  }

  await browser.close();
  console.log(`done -> ${OUT_DIR}`);
}

main().catch(err => { console.error(err); process.exit(1); });
