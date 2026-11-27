// End-to-end smoke test for Arctix Image. Start the dev server first (npm run dev), then:
//   npm run e2e            (uses Edge on Windows; set BROWSER=<path to a Chromium browser> elsewhere)
// Screenshots and exported files go to the OS temp folder.
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arctix-e2e-'));
const out = (f) => (f === 'subject.png' ? path.join(here, f) : path.join(tmp, f));
const URL_ = process.env.URL ?? 'http://localhost:5173/';
const BROWSER = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const errors = [];
const log = (...a) => console.log(...a);
const check = (cond, msg) => { log(cond ? 'PASS' : 'FAIL', msg); if (!cond) process.exitCode = 1; };
log('artifacts:', tmp);

const browser = await chromium.launch({ executablePath: BROWSER });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
// Force the download fallback so no native save dialog blocks the test.
await ctx.addInitScript(() => { delete window.showSaveFilePicker; window.showSaveFilePicker = undefined; });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'My Style' : undefined));

await page.goto(URL_);
await page.waitForTimeout(1200);
await page.screenshot({ path: out('01-initial.png') });

const layerNames = () => page.$$eval('.layer .name', (els) => els.map((e) => e.textContent));
check((await layerNames()).join(',') === 'Subtitle,Title,Vignette,Background', `template layers: ${await layerNames()}`);

// Select title, read X, drag on canvas, undo
await page.locator('.layer .name', { hasText: /^Title$/ }).click();
const xField = page.locator('.grid2 .row').first().locator('input');
const x0 = +(await xField.inputValue());
const canvas = page.locator('.viewport canvas');
const box = await canvas.boundingBox();
// find title on-screen: doc (640, 302) -> compute from zoom shown in UI
const zoom = parseInt(await page.textContent('.btn.zoom')) / 100;
const docW = 1280 * zoom, docH = 720 * zoom;
const ox = box.x + (box.width - docW) / 2, oy = box.y + (box.height - docH) / 2;
const sx = ox + 640 * zoom, sy = oy + 0.42 * 720 * zoom;
await page.mouse.move(sx, sy);
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(sx + i * 10, sy + i * 3);
await page.mouse.up();
const x1 = +(await xField.inputValue());
check(Math.abs(x1 - x0 - 100 / zoom) < 2, `drag moved title by ${x1 - x0} (expected ~${(100 / zoom).toFixed(1)})`);
await page.keyboard.press('Control+z');
check(+(await xField.inputValue()) === x0, 'one undo restores the whole drag');
await page.keyboard.press('Control+Shift+z');
check(+(await xField.inputValue()) === x1, 'redo reapplies the drag');

// Import an image via the hidden file input
await page.setInputFiles('input[type=file]', out('subject.png'));
await page.waitForTimeout(500);
check((await layerNames()).includes('subject'), 'image imported as layer');

// Apply a style from the Effects browser to the image
await page.click('.tabs button:has-text("Effects")');
await page.waitForTimeout(300);
await page.screenshot({ path: out('02-effects-browser.png') });
await page.hover('.style-card:has-text("Cutout Pop")');
await page.waitForTimeout(400);
await page.screenshot({ path: out('03-hover-preview.png') });
await page.click('.style-card:has-text("Cutout Pop") .style-apply');
await page.click('.tabs button:has-text("Properties")');
const fxNames = await page.$$eval('.fx-name', (els) => els.map((e) => e.textContent));
check(fxNames.join(',') === 'Stroke,Drop Shadow', `effects applied: ${fxNames}`);
// open stroke params, change width
await page.click('.fx-name:has-text("Stroke")');
await page.locator('.fx-params .row:has-text("Width") input[type=number]').fill('20');
await page.waitForTimeout(300);
await page.screenshot({ path: out('04-image-with-effects.png') });

// Add every effect to the title to make sure none throws
await page.locator('.layer .name', { hasText: /^Title$/ }).click();
const types = await page.$$eval('.add-fx option', (o) => o.map((x) => x.value).filter(Boolean));
for (const t of types) await page.selectOption('.add-fx', t);
await page.waitForTimeout(800);
check((await page.$$('.fx-item')).length === 2 + types.length, `all ${types.length} effects stacked on title`);
await page.screenshot({ path: out('05-all-effects.png') });
await page.evaluate(() => document.activeElement.blur());
for (let i = 0; i < types.length; i++) await page.keyboard.press('Control+z');
check((await page.$$('.fx-item')).length === 2, 'undo removes each added effect');

// Text tool
await page.keyboard.press('Escape');
await page.keyboard.press('t');
await page.mouse.click(ox + 200 * zoom, oy + 120 * zoom);
await page.waitForTimeout(200);
const focused = await page.evaluate(() => document.activeElement?.tagName);
check(focused === 'TEXTAREA', 'text tool creates a layer and focuses its text');
await page.keyboard.type('EPIC');
check((await layerNames()).includes('Text'), 'text layer added');

// Variants + preview
await page.click('button:has-text("+ Variant")');
check((await page.$$('.variant')).length === 2, 'variant duplicated');
await page.keyboard.press('Escape');
await page.locator('.viewport canvas').click({ position: { x: 5, y: 5 } });
await page.keyboard.press('p');
await page.waitForTimeout(800);
await page.screenshot({ path: out('06-feed-preview.png') });
check((await page.$$('.thumb-canvas')).length === 8, 'feed preview shows 2 variants × 4 sizes');
await page.keyboard.press('p');

// Export
await page.keyboard.press('Control+e');
await page.waitForSelector('.export-info:not(:has-text("measuring"))');
const info = await page.textContent('.export-info');
log('export info:', info);
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal .btn.primary')]);
await dl.saveAs(out('export.jpg'));
check(fs.statSync(out('export.jpg')).size > 10000, `exported ${dl.suggestedFilename()}`);

// Save project, reload, reopen
const [save] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
await save.saveAs(out('test.arctix'));
check(save.suggestedFilename().endsWith('.arctix'), `saved ${save.suggestedFilename()}`);
const before = await layerNames();
await page.reload();
await page.waitForTimeout(800);
check(!(await page.$('.banner')), 'no recovery banner after a clean save');
await page.setInputFiles('input[type=file]', out('test.arctix'));
await page.waitForTimeout(800);
check((await layerNames()).join() === before.join(), `reopened project layers match: ${await layerNames()}`);
check((await page.$$('.variant')).length === 2, 'reopened project keeps both variants');

// Crash recovery: edit, wait for autosave, reload
await page.click('.layer:has-text("subject") .name');
await page.keyboard.press('Delete');
await page.waitForTimeout(2200);
await page.reload();
await page.waitForTimeout(800);
check(!!(await page.$('.banner')), 'recovery banner offered after unsaved edits');
await page.click('.banner .btn.primary');
await page.waitForTimeout(800);
check(!(await layerNames()).includes('subject'), 'restored session has the unsaved deletion');

// Corrupt file
fs.writeFileSync(out('bad.arctix'), 'not a zip');
await page.setInputFiles('input[type=file]', out('bad.arctix'));
await page.waitForTimeout(400);
const toastText = await page.textContent('.toasts');
check(/not an Arctix project/.test(toastText), `corrupt file reported: ${toastText}`);

// Light theme
await page.click('button[aria-label="Toggle light or dark theme"]');
await page.waitForTimeout(300);
await page.screenshot({ path: out('07-light.png') });

check(errors.length === 0, `console errors: ${JSON.stringify(errors)}`);
await browser.close();
