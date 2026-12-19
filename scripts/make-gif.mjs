/**
 * Record a replay as a GIF, for the README and the launch posts.
 *
 *   node scripts/make-gif.mjs <exported session.html> <out.gif> [speed] [seconds]
 *
 * Plays the exported file at the given speed in Chrome and keeps a frame every
 * 200 ms. Frames that did not change are merged, so pauses cost nothing.
 */
import { chromium } from '@playwright/test';
import gifenc from 'gifenc';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

const { GIFEncoder, applyPalette, quantize } = gifenc;

const [input, out, speed = '2', seconds = '24'] = process.argv.slice(2);
if (!input || !out) {
  console.error('Usage: node scripts/make-gif.mjs <session.html> <out.gif> [speed] [seconds]');
  process.exit(2);
}
const VIEW = { width: 1200, height: 720 };
const SCALE = 0.7;
const STEP_MS = 200;

/** Shrink an RGBA image by averaging the pixels that fall into each new one. */
function shrink({ data, width, height }) {
  const w = Math.round(width * SCALE);
  const h = Math.round(height * SCALE);
  const outData = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / SCALE);
    const y1 = Math.min(height, Math.floor((y + 1) / SCALE));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / SCALE);
      const x1 = Math.min(width, Math.floor((x + 1) / SCALE));
      const sum = [0, 0, 0];
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * width + sx) * 4;
          sum[0] += data[i];
          sum[1] += data[i + 1];
          sum[2] += data[i + 2];
          n++;
        }
      }
      const o = (y * w + x) * 4;
      outData[o] = sum[0] / n;
      outData[o + 1] = sum[1] / n;
      outData[o + 2] = sum[2] / n;
      outData[o + 3] = 255;
    }
  }
  return { data: outData, width: w, height: h };
}

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: VIEW, colorScheme: 'dark' });
await page.goto(`${pathToFileURL(input).href}#/play/${speed}`);
await page.waitForTimeout(600);
const frames = [];
const start = Date.now();
let last = null;
while (Date.now() - start < Number(seconds) * 1000) {
  const at = Date.now();
  const png = PNG.sync.read(await page.screenshot());
  const frame = shrink(png);
  const same = last && Buffer.compare(Buffer.from(last.data), Buffer.from(frame.data)) === 0;
  if (same) frames.at(-1).delay += STEP_MS;
  else frames.push({ ...frame, delay: STEP_MS });
  last = frame;
  await page.waitForTimeout(Math.max(0, STEP_MS - (Date.now() - at)));
}
await browser.close();

// One palette for all frames: the interface uses few colours.
const sample = frames.filter((_, i) => i % Math.ceil(frames.length / 12) === 0);
const joined = new Uint8Array(sample.reduce((n, f) => n + f.data.length, 0));
let offset = 0;
for (const f of sample) {
  joined.set(f.data, offset);
  offset += f.data.length;
}
const palette = quantize(joined, 64);
const gif = GIFEncoder();
for (const [i, f] of frames.entries()) {
  const index = applyPalette(f.data, palette);
  const delay = i === frames.length - 1 ? 2_500 : f.delay;
  gif.writeFrame(index, f.width, f.height, i === 0 ? { palette, delay } : { delay });
}
gif.finish();
writeFileSync(out, gif.bytes());
console.log(`${frames.length} frames, ${(gif.bytes().length / 1e6).toFixed(1)} MB`);
