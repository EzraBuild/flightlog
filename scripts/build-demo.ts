/**
 * Make the landing page's demo from an exported session: shorten the folder the
 * session ran in, which is a long temporary path, everywhere in the data.
 *
 *   node scripts/build-demo.ts <export.html> <long folder> <short folder> <out.html>
 *
 * The caption on the page says that the path was shortened.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [input, long, short, out] = process.argv.slice(2);
if (!input || !long || !short || !out) {
  console.error('Usage: node scripts/build-demo.ts <export.html> <long> <short> <out.html>');
  process.exit(2);
}
const html = readFileSync(input, 'utf8');
const forms = (p: string) => [
  p,
  p.replaceAll('/', '\\'),
  p.replaceAll('/', '\\\\'),
  p.replaceAll('/', '\\\\\\\\'),
];
let result = html;
let count = 0;
const longForms = forms(long);
const shortForms = forms(short);
// Longest first: the forms with more backslashes contain the shorter ones.
for (const i of [3, 2, 1, 0]) {
  const parts = result.split(longForms[i]!);
  count += parts.length - 1;
  result = parts.join(shortForms[i]!);
}
writeFileSync(out, result);
console.log(`${count} places shortened, ${(Buffer.byteLength(result) / 1e6).toFixed(2)} MB`);
