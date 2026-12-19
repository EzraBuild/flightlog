/**
 * Licences of the code and fonts that Flightreel ships, as its licences require.
 * Writes dist/THIRD_PARTY_NOTICES.txt and puts the same text, as a comment, at the
 * top of the export page, so every exported file carries it too.
 * Run by `pnpm build` after the export page is built: node scripts/notices.mjs
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const dist = path.join(root, 'dist');

/** Packages in the export page (found by vite.export.config.ts), plus what the rest adds. */
const listFile = path.join(dist, 'packages.json');
const packages = JSON.parse(readFileSync(listFile, 'utf8'));
// It holds folders of this computer: it must not ship.
rmSync(listFile);
for (const name of [
  'diff',
  'zod',
  '@fontsource-variable/geist',
  '@fontsource-variable/geist-mono',
  '@shikijs/langs',
]) {
  if (!packages.some((p) => p.name === name)) {
    packages.push({ name, dir: path.join(root, 'node_modules', name) });
  }
}
packages.sort((a, b) => (a.name < b.name ? -1 : 1));

const parts = packages.map(({ name, dir }) => {
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  const text = file ? readFileSync(path.join(dir, file), 'utf8').trim() : `License: ${pkg.license}`;
  return `${name} ${pkg.version} (${pkg.license})\n\n${text}`;
});
const notices = [
  'Flightreel includes the following third-party software and fonts.',
  'The code grammars in exported files come from @shikijs/langs, which collects them from',
  'their projects under their own licences: https://github.com/shikijs/textmate-grammars-themes',
  '',
  parts.join(`\n\n${'='.repeat(72)}\n\n`),
].join('\n');
writeFileSync(path.join(dist, 'THIRD_PARTY_NOTICES.txt'), notices + '\n');

const page = path.join(dist, 'export', 'index.html');
if (existsSync(page)) {
  const html = readFileSync(page, 'utf8');
  // A comment may not contain "--", and some licence texts do.
  const comment = `<!--\n${notices.replace(/-{2,}/g, (d) => d.split('').join(' '))}\n-->`;
  writeFileSync(
    page,
    html.replace(/^<!doctype html>/i, (d) => `${d}\n${comment}`),
  );
}
console.log(`${packages.length} packages and fonts, notices written`);
