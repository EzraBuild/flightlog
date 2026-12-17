import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Session } from '../core/model.js';
import { parseGemini } from '../core/parse/gemini.js';

/**
 * Gemini CLI keeps the project folder next to the chats, not in them:
 * `<project>/.project_root` beside `<project>/chats/session-*.json`.
 */
async function projectRoot(file: string): Promise<string | undefined> {
  try {
    const text = await readFile(path.join(path.dirname(file), '..', '.project_root'), 'utf8');
    return text.trim() || undefined;
  } catch {
    return undefined; // Older versions did not write it.
  }
}

export async function readGemini(file: string, idHint?: string): Promise<Session> {
  const [text, cwd] = await Promise.all([readFile(file, 'utf8'), projectRoot(file)]);
  return parseGemini(text, {
    file,
    ...(idHint ? { fallbackSessionId: idHint } : {}),
    ...(cwd ? { cwd } : {}),
  });
}
