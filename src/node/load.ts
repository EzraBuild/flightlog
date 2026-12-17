import { readFile } from 'node:fs/promises';
import type { AgentKind, Session } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import { CodexParser } from '../core/parse/codex.js';
import { parseGemini } from '../core/parse/gemini.js';
import { readLines } from './lines.js';
import { attachClaudeSubagents } from './subagents.js';

export interface LoadOptions {
  agent: AgentKind;
  file: string;
  idHint?: string;
  /** Load subagent transcripts and attach them to their tool call. Default true. */
  subagents?: boolean;
}

/** Parse one session log from disk, streaming JSONL so huge files stay in bounds. */
export async function loadSession(opts: LoadOptions): Promise<Session> {
  const { agent, file } = opts;
  const parserOpts = { file, ...(opts.idHint ? { fallbackSessionId: opts.idHint } : {}) };
  if (agent === 'gemini') {
    return parseGemini(await readFile(file, 'utf8'), parserOpts);
  }
  if (agent === 'codex') {
    const parser = new CodexParser(parserOpts);
    await readLines(file, parser);
    return parser.finish();
  }
  const parser = new ClaudeParser(parserOpts);
  await readLines(file, parser);
  const session = parser.finish();
  if (opts.subagents !== false) await attachClaudeSubagents(session, parser.seen);
  return session;
}
