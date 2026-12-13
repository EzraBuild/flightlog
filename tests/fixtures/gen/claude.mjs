// Generates the synthetic Claude Code fixture. Shapes copied from real logs; content is fake.
import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2];
const SID = '11111111-2222-3333-4444-555555555555';
const cwd = '/home/dev/acme-api';
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
let t = Date.parse('2026-11-02T09:00:00.000Z');
const ts = (sec = 5) => new Date((t += sec * 1000)).toISOString();
const base = (extra = {}) => ({ parentUuid: null, isSidechain: false, userType: 'external', entrypoint: 'cli', cwd, sessionId: SID, version: '2.1.340', gitBranch: 'main', ...extra });
const lines = [];
const push = (o) => lines.push(JSON.stringify(o));
const usage = (i, o, cr = 0, cw = 0) => ({ input_tokens: i, cache_creation_input_tokens: cw, cache_read_input_tokens: cr, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: cw }, output_tokens: o, service_tier: 'standard' });
const asst = (msgId, block, u, extra = {}) => push({ ...base(), message: { model: 'claude-opus-5-5', id: msgId, type: 'message', role: 'assistant', content: [block], stop_reason: null, usage: u }, requestId: 'req_x', type: 'assistant', uuid: uuid(), timestamp: ts(2), ...extra });
const result = (toolId, content, toolUseResult, isError) => push({ ...base(), type: 'user', message: { role: 'user', content: [{ tool_use_id: toolId, type: 'tool_result', content, ...(isError !== undefined ? { is_error: isError } : {}) }] }, uuid: uuid(), timestamp: ts(3), toolUseResult, sourceToolAssistantUUID: 'x' });

push({ type: 'session-owner', accountUuid: 'acct', organizationUuid: 'org', sessionId: SID });
push({ type: 'permission-mode', permissionMode: 'default', sessionId: SID });
push({ type: 'file-history-snapshot', messageId: 'm0', snapshot: { messageId: 'm0', trackedFileBackups: {}, timestamp: ts(0) }, isSnapshotUpdate: false });
// isMeta caveat: skipped
push({ ...base(), type: 'user', isMeta: true, message: { role: 'user', content: 'Caveat: local command output below.' }, uuid: uuid(), timestamp: ts(1) });
// Prompt with a system reminder that must be stripped
push({ ...base(), type: 'user', message: { role: 'user', content: 'Add rate limiting to the login endpoint.\n<system-reminder>internal note</system-reminder>' }, uuid: uuid(), timestamp: ts(1), promptId: 'p1' });
// Message 1: hidden thinking, text, Bash tool. Usage repeats and grows per line.
asst('msg_01', { type: 'thinking', thinking: '', signature: 'sig' }, usage(10, 5, 1000, 2000));
asst('msg_01', { type: 'text', text: 'I will look at the auth routes first.' }, usage(10, 40, 1000, 2000));
asst('msg_01', { type: 'tool_use', id: 'toolu_bash1', name: 'Bash', input: { command: 'ls src/auth', description: 'List auth files' } }, usage(10, 80, 1000, 2000));
result('toolu_bash1', 'login.ts\nsession.ts', { stdout: 'login.ts\nsession.ts', stderr: '', interrupted: false, isImage: false, noOutputExpected: false }, false);
// Message 2: Read
asst('msg_02', { type: 'tool_use', id: 'toolu_read1', name: 'Read', input: { file_path: `${cwd}/src/auth/login.ts` } }, usage(5, 30, 3000, 500));
result('toolu_read1', '1\texport function login() {}\n', { type: 'text', file: { filePath: `${cwd}/src/auth/login.ts`, content: 'export function login() {}\n', numLines: 1, startLine: 1, totalLines: 1 } });
// Message 3: Edit with structuredPatch
asst('msg_03', { type: 'tool_use', id: 'toolu_edit1', name: 'Edit', input: { file_path: `${cwd}/src/auth/login.ts`, old_string: 'export function login() {}', new_string: "import { limit } from './limit';\n\nexport function login() {\n  limit();\n}", replace_all: false } }, usage(5, 120, 3500, 400));
result('toolu_edit1', `The file ${cwd}/src/auth/login.ts has been updated successfully.`, { filePath: `${cwd}/src/auth/login.ts`, oldString: 'export function login() {}', newString: "import { limit } from './limit';\n\nexport function login() {\n  limit();\n}", originalFile: 'export function login() {}\n', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 5, lines: ['-export function login() {}', "+import { limit } from './limit';", '+', '+export function login() {', '+  limit();', '+}'] }], userModified: false, replaceAll: false });
// Message 4: Write (create)
asst('msg_04', { type: 'tool_use', id: 'toolu_write1', name: 'Write', input: { file_path: `${cwd}/src/auth/limit.ts`, content: 'export function limit() {\n  return true;\n}\n' } }, usage(5, 60, 4000, 300));
result('toolu_write1', `File created successfully at: ${cwd}/src/auth/limit.ts`, { type: 'create', filePath: `${cwd}/src/auth/limit.ts`, content: 'export function limit() {\n  return true;\n}\n', structuredPatch: [], originalFile: null, userModified: false });
// Message 5: failing Bash
asst('msg_05', { type: 'tool_use', id: 'toolu_bash2', name: 'Bash', input: { command: 'npm test' } }, usage(5, 20, 4500, 100));
result('toolu_bash2', 'Exit code 1\nFAIL src/auth/login.test.ts', 'Error: Exit code 1\nFAIL src/auth/login.test.ts', true);
// Message 6: subagent
asst('msg_06', { type: 'tool_use', id: 'toolu_agent1', name: 'Agent', input: { description: 'Find rate limit docs', subagent_type: 'general-purpose', prompt: 'Find docs' } }, usage(5, 50, 5000, 100));
result('toolu_agent1', [{ type: 'text', text: 'Found the docs.' }], { status: 'completed', prompt: 'Find docs', agentId: 'a1b2c3d4e5f6a7b8c', agentType: 'general-purpose', content: [{ type: 'text', text: 'Found the docs.' }], totalDurationMs: 9000, totalTokens: 1200, totalToolUseCount: 1, usage: usage(2, 100) });
// Unknown content block in an assistant message
asst('msg_07', { type: 'hologram', data: 'future block' }, usage(1, 1));
// Compaction
push({ ...base(), parentUuid: null, logicalParentUuid: 'x', type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', isMeta: false, timestamp: ts(30), uuid: uuid(), level: 'info', compactMetadata: { trigger: 'auto', preTokens: 180000, postTokens: 20000 } });
push({ ...base(), type: 'user', isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: 'Summary: added rate limiting.' }, uuid: uuid(), timestamp: ts(1) });
// API error retry
push({ ...base(), type: 'system', subtype: 'api_error', level: 'error', error: { message: 'overloaded' }, retryInMs: 500, retryAttempt: 1, maxRetries: 10, timestamp: ts(1), uuid: uuid() });
// Slash command prompt and local command output
push({ ...base(), type: 'user', message: { role: 'user', content: '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>' }, uuid: uuid(), timestamp: ts(10) });
push({ ...base(), type: 'user', message: { role: 'user', content: '<local-command-stdout>Set model to opus</local-command-stdout>' }, uuid: uuid(), timestamp: ts(1) });
// Prompt with an image
push({ ...base(), type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Why does this page look broken?' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] }, uuid: uuid(), timestamp: ts(20) });
asst('msg_08', { type: 'text', text: 'The grid overflows on small screens.' }, usage(3, 30, 6000, 0));
// Interrupt
push({ ...base(), type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, uuid: uuid(), timestamp: ts(5) });
// A conversation record of a type we do not know yet
push({ ...base(), type: 'hologram-event', uuid: uuid(), timestamp: ts(1), payload: { x: 1 } });
// A sidecar record of a type we do not know (skipped quietly)
push({ type: 'telemetry-ledger', sessionId: SID, v: 1 });
// Corrupt line (truncated write)
lines.push('{"parentUuid":"x","type":"user","message":{"role":"us');
// Titles, cost, PR link
push({ type: 'ai-title', aiTitle: 'Add login rate limiting', sessionId: SID });
push({ type: 'custom-title', customTitle: 'Rate limit login', sessionId: SID });
push({ type: 'cost-state', sessionId: SID, totalCostUSD: 0.4213, totalLinesAdded: 8, totalLinesRemoved: 1, modelUsage: {} });
push({ type: 'pr-link', sessionId: SID, prNumber: 42, prUrl: 'https://github.com/acme/api/pull/42', prRepository: 'acme/api', timestamp: ts(1) });
fs.writeFileSync(path.join(out, `${SID}.jsonl`), lines.join('\n') + '\n');

// Subagent transcript
const sub = [];
const subBase = { ...base(), isSidechain: true, agentId: 'a1b2c3d4e5f6a7b8c' };
sub.push(JSON.stringify({ ...subBase, type: 'user', message: { role: 'user', content: 'Find docs' }, uuid: uuid(), timestamp: ts(1) }));
sub.push(JSON.stringify({ ...subBase, type: 'assistant', message: { model: 'claude-haiku-5-5', id: 'msg_s1', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_s1', name: 'WebFetch', input: { url: 'https://example.com/docs', prompt: 'rate limits' } }], usage: usage(2, 100) }, uuid: uuid(), timestamp: ts(2) }));
sub.push(JSON.stringify({ ...subBase, type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_s1', type: 'tool_result', content: 'Docs say 5 per minute.' }] }, uuid: uuid(), timestamp: ts(2), toolUseResult: { bytes: 100, code: 200, codeText: 'OK', result: 'Docs say 5 per minute.', durationMs: 900, url: 'https://example.com/docs' } }));
fs.writeFileSync(path.join(out, SID, 'subagents', 'agent-a1b2c3d4e5f6a7b8c.jsonl'), sub.join('\n') + '\n');
console.log('lines', lines.length);
