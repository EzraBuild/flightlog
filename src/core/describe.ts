import type { Step, ToolCategory, ToolStep } from './model.js';
import { firstLine, isRecord } from './parse/common.js';
import { commandText } from './parse/tools.js';

/** Words for a step, the same in the viewer, in search results and in exports. */

const TOOL_LABEL: Record<ToolCategory, string> = {
  bash: 'Run',
  edit: 'Edit',
  write: 'Write',
  read: 'Read',
  search: 'Search',
  web: 'Web',
  mcp: 'MCP',
  agent: 'Subagent',
  todo: 'Plan',
  other: 'Tool',
};

const EVENT_LABEL: Record<string, string> = {
  interrupted: 'Stopped',
  compact: 'Context',
  'api-error': 'API error',
  'stream-error': 'API error',
  'local-command': 'Output',
  local_command: 'Output',
  informational: 'Note',
  scheduled_task_fire: 'Scheduled',
  model_refusal_fallback: 'Model switch',
  model_refusal_no_fallback: 'Refused',
};

export function labelOf(step: Step): string {
  switch (step.kind) {
    case 'prompt':
      return step.command ? 'Command' : 'Prompt';
    case 'message':
      return 'Agent';
    case 'thinking':
      return 'Thinking';
    case 'unknown':
      return 'Unknown';
    case 'system':
      return Object.hasOwn(EVENT_LABEL, step.subtype) ? EVENT_LABEL[step.subtype]! : 'Event';
    case 'tool':
      return TOOL_LABEL[step.category];
  }
}

/** One line that says what the step is about. */
export function titleOf(step: Step): string {
  if (step.kind === 'tool') return step.title;
  if (step.kind === 'unknown') return step.recordType;
  if (step.kind === 'thinking' && step.hidden) return 'The log does not have the text';
  return firstLine(step.text.text, 200);
}

/** The full command of a step that ran one. The title only has its first line. */
export function commandOf(step: ToolStep): string {
  const { text } = step.input;
  if (!text.startsWith('{')) return text || step.title;
  try {
    const input: unknown = JSON.parse(text);
    if (isRecord(input)) return commandText(input.command ?? input.cmd) || step.title;
  } catch {
    // The input was cut because it is very long.
  }
  return step.title;
}
