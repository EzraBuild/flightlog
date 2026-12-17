import {
  createCssVariablesTheme,
  createHighlighterCoreSync,
  type LanguageRegistration,
} from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';

/** A piece of a line in one colour. No colour means the colour of normal text. */
export interface Token {
  text: string;
  color?: string;
}

const theme = createCssVariablesTheme({ name: 'flightreel', variablePrefix: '--code-' });
const shiki = createHighlighterCoreSync({
  themes: [theme],
  langs: [],
  // Patterns it cannot convert are skipped: less colour instead of an error.
  engine: createJavaScriptRegexEngine({ forgiving: true }),
});

export const addGrammar = (grammar: LanguageRegistration[]): void =>
  shiki.loadLanguageSync(grammar);

const PLAIN = 'var(--code-foreground)';

/** Colours for a piece of code, per line. Very long lines stay plain. */
export function tokenize(code: string, lang: string): Token[][] {
  const lines = shiki.codeToTokensBase(code, {
    lang,
    theme: 'flightreel',
    tokenizeMaxLineLength: 1_000,
    tokenizeTimeLimit: 100,
  });
  return lines.map((line) =>
    line.map((t) =>
      t.color && t.color !== PLAIN ? { text: t.content, color: t.color } : { text: t.content },
    ),
  );
}
