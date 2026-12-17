import { useEffect, useSyncExternalStore } from 'react';
import type { LanguageRegistration } from 'shiki/core';
import type { Token } from './shiki';

/**
 * Colours for code, worked out when the browser has time. Code is readable right
 * away in one colour; scrolling never waits for this.
 */

type Provider = (lang: string) => Promise<LanguageRegistration[] | null>;
let provider: Provider = () => Promise.resolve(null);
/** Where grammars come from: the local server, or the exported file itself. */
export const provideGrammars = (p: Provider): void => {
  provider = p;
};

const KEEP = 600;
const results = new Map<string, Token[][]>();
const wanted = new Map<string, { code: string; lang: string }>();
const grammars = new Map<string, 'loading' | 'ready' | 'none'>();
const listeners = new Set<() => void>();
let tokenize: typeof import('./shiki').tokenize | null = null;
let scheduled = false;

const keyOf = (code: string, lang: string): string => `${lang}\n${code}`;

const idle: (run: (d: { timeRemaining(): number }) => void) => void =
  'requestIdleCallback' in globalThis
    ? (run) => requestIdleCallback(run, { timeout: 400 })
    : (run) => setTimeout(() => run({ timeRemaining: () => 8 }), 30);

async function loadGrammar(lang: string): Promise<void> {
  grammars.set(lang, 'loading');
  try {
    const [shiki, grammar] = await Promise.all([import('./shiki'), provider(lang)]);
    if (grammar) shiki.addGrammar(grammar);
    tokenize = shiki.tokenize;
    grammars.set(lang, grammar ? 'ready' : 'none');
  } catch {
    grammars.set(lang, 'none'); // The code stays in one colour.
  }
  schedule();
}

function schedule(): void {
  if (scheduled || wanted.size === 0) return;
  scheduled = true;
  idle((deadline) => {
    scheduled = false;
    let done = 0;
    // Newest first: that is what is on screen now.
    for (const [key, { code, lang }] of [...wanted].reverse()) {
      if (done > 0 && deadline.timeRemaining() < 4) break;
      const grammar = grammars.get(lang);
      if (!grammar) void loadGrammar(lang);
      if (grammar === 'loading' || !grammar) continue;
      wanted.delete(key);
      if (grammar === 'none') continue;
      try {
        results.set(key, tokenize!(code, lang));
      } catch {
        grammars.set(lang, 'none');
      }
      done++;
    }
    for (const old of results.keys()) {
      if (results.size <= KEEP) break;
      results.delete(old);
    }
    if (done) for (const l of listeners) l();
    if ([...wanted.values()].some((w) => grammars.get(w.lang) === 'ready')) schedule();
  });
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** Coloured lines of `code`, or null while they are not ready (or never will be). */
export function useHighlight(code: string, lang: string | null): Token[][] | null {
  const tokens = useSyncExternalStore(subscribe, () =>
    lang ? (results.get(keyOf(code, lang)) ?? null) : null,
  );
  const missing = tokens === null;
  useEffect(() => {
    if (!lang || !code || !missing || grammars.get(lang) === 'none') return;
    const key = keyOf(code, lang);
    wanted.set(key, { code, lang });
    schedule();
    // Scrolled away before its turn came: no need any more.
    return () => void wanted.delete(key);
  }, [code, lang, missing]);
  return tokens;
}
