import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AgentKind, Session } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import { CodexParser } from '../core/parse/codex.js';
import { parseGemini } from '../core/parse/gemini.js';
import { readLines } from './lines.js';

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
  const parser =
    agent === 'claude-code' ? new ClaudeParser(parserOpts) : new CodexParser(parserOpts);
  await readLines(file, parser);
  const session = parser.finish();
  if (agent === 'claude-code' && opts.subagents !== false) await attachClaudeSubagents(session);
  return session;
}

/** Claude Code keeps subagent transcripts in <session>/subagents/agent-<id>.jsonl. */
async function attachClaudeSubagents(session: Session): Promise<void> {
  const dir = path.join(session.meta.file.replace(/\.jsonl$/, ''), 'subagents');
  if (!existsSync(dir)) return;
  for (const step of session.steps) {
    if (step.kind !== 'tool' || !step.subagent) continue;
    const file = path.join(dir, `agent-${step.subagent.agentId}.jsonl`);
    if (!existsSync(file)) {
      session.warnings.notes.push(`Subagent transcript missing for ${step.subagent.agentId}`);
      continue;
    }
    const parser = new ClaudeParser({ file, agentId: step.subagent.agentId });
    await readLines(file, parser);
    const sub = parser.finish();
    step.subagent.steps = sub.steps;
    for (const m of sub.meta.models)
      if (!session.meta.models.includes(m)) session.meta.models.push(m);
    session.warnings.corruptLines += sub.warnings.corruptLines;
    session.warnings.unknownRecords += sub.warnings.unknownRecords;
  }
}
