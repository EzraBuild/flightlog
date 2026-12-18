/**
 * Write the code grammars that exports can carry to dist/grammars/<name>.json.
 * An export takes only the ones its session needs.
 * Run by `pnpm build`: node scripts/build-grammars.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ALL_LANGUAGES } from '../src/core/languages.ts';

const out = path.join(import.meta.dirname, '../dist/grammars');
mkdirSync(out, { recursive: true });
let bytes = 0;
for (const lang of ALL_LANGUAGES) {
  const { default: grammar } = (await import(`@shikijs/langs/${lang}`)) as { default: unknown[] };
  const text = JSON.stringify(grammar);
  bytes += text.length;
  writeFileSync(path.join(out, `${lang}.json`), text);
}
console.log(`${ALL_LANGUAGES.length} grammars, ${Math.round(bytes / 1024)} KB, in dist/grammars`);
