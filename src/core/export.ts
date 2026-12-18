import type { SessionDetail } from './api.js';
import type { Finding } from './redact/redact.js';
import { languageOfFence, languageOfFile } from './languages.js';
import type { Session, Step } from './model.js';
import { parseMarkdown } from './markdown.js';

/** What an exported file carries besides the viewer itself. Platform-free. */
export interface ExportData {
  /** Version of Flightreel that made the file. */
  version: string;
  exportedAt: number;
  detail: SessionDetail;
  /** Grammars for the code colours, only those the session needs. */
  grammars: Record<string, unknown[]>;
  redacted: boolean;
  /** How many secrets and personal details were removed. */
  removed: number;
  fileContents: boolean;
  /** Subagents whose steps are left out. */
  subagentsLeftOut: number;
}

export interface ExportOptions {
  /** Remove secrets and personal data. Default true. */
  redact?: boolean;
  /** Keep file contents and diffs, not only their line counts. Default true. */
  fileContents?: boolean;
  /** Keep the steps of subagents. Default true. */
  subagents?: boolean;
}

export interface ExportPreview {
  findings: Finding[];
  /** Size of the file in bytes. */
  bytes: number;
  steps: number;
  subagents: number;
  subagentsLeftOut: number;
  ms: number;
}

/** Leave out what files contain: diffs become line counts, file reads lose their text. */
export function withoutFileContents(session: Session): Session {
  const strip = (steps: Step[]): Step[] =>
    steps.map((s) => {
      if (s.kind !== 'tool') return s;
      const sub = s.subagent && { ...s.subagent, steps: strip(s.subagent.steps) };
      const files = ['edit', 'write', 'read'].includes(s.category);
      const changes = s.changes.map((c) => ({ ...c, hunks: [], hidden: true }));
      const out: Step = { ...s, changes };
      if (sub) out.subagent = sub;
      if (files) {
        out.input = { text: '' };
        delete out.output;
      }
      return out;
    });
  return { ...session, steps: strip(session.steps) };
}

/** Grammars the viewer will ask for: file types of changes and code blocks in messages. */
export function languagesOf(steps: readonly Step[], out = new Set<string>()): Set<string> {
  for (const s of steps) {
    if (s.kind === 'message' || s.kind === 'thinking') {
      if (!s.text.text.includes('```') && !s.text.text.includes('~~~')) continue;
      for (const b of parseMarkdown(s.text.text)) {
        const lang = b.kind === 'code' ? languageOfFence(b.info) : null;
        if (lang) out.add(lang);
      }
    }
    if (s.kind !== 'tool') continue;
    if (s.category === 'bash') out.add('shellscript');
    if (s.input.text.startsWith('{')) out.add('json');
    for (const c of s.changes) {
      const lang = languageOfFile(c.path);
      if (lang && c.hunks.length) out.add(lang);
    }
    if (s.subagent) languagesOf(s.subagent.steps, out);
  }
  return out;
}

const DATA_TAG = '<script id="flightreel-data" type="application/json"></script>';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Put the data into the viewer page. `<` is written as \u003c, so no text from a
 * log can end the script element or start a comment.
 */
export function fillTemplate(template: string, data: ExportData): string {
  if (template.split(DATA_TAG).length !== 2) {
    throw new Error('The export template needs exactly one place for data.');
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const title = `${data.detail.session.meta.title} - Flightreel`;
  return template
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
    .replace(
      DATA_TAG,
      () => `<script id="flightreel-data" type="application/json">${json}</script>`,
    );
}

/** File name for an export: the title as words, and the date. */
export function exportName(session: Session): string {
  const words = session.meta.title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  const day =
    session.meta.startedAt === null
      ? ''
      : new Date(session.meta.startedAt).toISOString().slice(0, 10);
  return `${[words || 'session', day].filter(Boolean).join('-')}.flightreel.html`;
}
