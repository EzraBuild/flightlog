// Generates a Claude Code fixture with one record of every shape seen in real logs
// (tests/local/shapes-real.test.ts lists them). Field names copied from real logs;
// every value is made up.
// Run: node tests/fixtures/gen/every-record.mjs tests/fixtures/claude/-home-dev-records
import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2];
const SID = '22222222-3333-4444-5555-666666666666';
const cwd = '/home/dev/records';
let n = 0;
const uuid = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
let t = Date.parse('2026-11-20T10:00:00.000Z');
const ts = (sec = 2) => new Date((t += sec * 1000)).toISOString();
const base = () => ({ parentUuid: null, isSidechain: false, userType: 'external', entrypoint: 'cli', cwd, sessionId: SID, version: '2.1.352', gitBranch: 'main' });
const lines = [];
const push = (o) => lines.push(JSON.stringify(o));
const system = (subtype, extra) => push({ ...base(), type: 'system', subtype, isMeta: false, uuid: uuid(), timestamp: ts(), ...extra });

push({ ...base(), type: 'user', message: { role: 'user', content: 'Tidy up the config loader.' }, uuid: uuid(), timestamp: ts() });
// Sidecar records: skipped on purpose.
push({ type: 'mode', mode: 'normal', sessionId: SID });
push({ type: 'agent-name', agentName: 'tidy-config', sessionId: SID });
push({ type: 'tools-used', sessionId: SID, tools: ['Read', 'Edit'] });
push({ type: 'last-prompt', lastPrompt: 'Tidy up the config loader.', sessionId: SID });
push({ type: 'isolation-latch', side: 'main', sessionId: SID });
push({ type: 'atis-latch', sessionId: SID, value: true });
push({ type: 'api-request', sessionId: SID, requestId: 'req_1', timestamp: ts(0) });
push({ type: 'api-request-route', sessionId: SID, requestId: 'req_1', route: 'default' });
push({ type: 'api-request-shape', sessionId: SID, requestId: 'req_1', shape: {} });
push({
  type: 'api-request-blob',
  sessionId: SID,
  requestId: 'req_1',
  message: {
    content: [
      { type: 'text', text: 'context' },
      { type: 'thinking', thinking: '' },
      { type: 'tool_use', id: 'toolu_blob', name: 'Read', input: {} },
      { type: 'tool_result', tool_use_id: 'toolu_blob', content: 'x' },
      { type: 'tool_addition', name: 'Grep' },
      { type: 'tool_removal', name: 'Grep' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } },
    ],
  },
});
push({ type: 'api-request-blob', sessionId: SID, requestId: 'req_2', message: { content: 'plain text request' } });
push({ type: 'data-flow-records', sessionId: SID, records: [] });
push({ type: 'data-flow-incomplete', sessionId: SID });
push({ type: 'queue-operation', operation: 'enqueue', timestamp: ts(0), sessionId: SID, content: 'later' });
push({ type: 'file-history-delta', sessionId: SID, messageId: 'm1', delta: {} });
push({ type: 'frame-link', sessionId: SID, path: '/frames/1', frameUrl: 'https://example.com/frame', title: 'Frame', artifactCount: 0, timestamp: ts(0) });
push({ type: 'bridge-session', sessionId: SID, bridgeId: 'b1' });
push({ type: 'call-started', sessionId: SID, timestamp: ts(0), toolUseId: 'toolu_read', name: 'Read', input: { file_path: `${cwd}/config.ts` }, promptUuid: 'p', lastRowUuid: 'r' });
push({ type: 'artifact-autoreact-ledger', sessionId: SID, entries: [] });
push({ type: 'artifact-comment-monitor', sessionId: SID, state: 'idle' });
push({ type: 'derived-from', v: 1, sessionId: SID, sessions: [] });
push({ type: 'fork-context-ref', agentId: 'a0', parentSessionId: SID, parentLastUuid: 'x', contextLength: 10 });
push({ type: 'continued-in', timestamp: ts(0), sessionId: SID, continuedInSessionId: '33333333-0000-4000-8000-000000000000' });
push({ ...base(), type: 'attachment', attachment: { type: 'file', path: `${cwd}/notes.md` }, uuid: uuid(), timestamp: ts() });

// The agent works.
push({ ...base(), type: 'assistant', message: { model: 'claude-opus-5-5', id: 'msg_r1', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_read', name: 'Read', input: { file_path: `${cwd}/config.ts` } }], usage: { input_tokens: 5, output_tokens: 20, cache_read_input_tokens: 900 } }, uuid: uuid(), timestamp: ts() });
push({ ...base(), type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_read', type: 'tool_result', content: 'export const config = {};' }] }, uuid: uuid(), timestamp: ts(), toolUseResult: { type: 'text' } });

// A declined call: the tool call and its error result, with the declined-call
// sidecar record between them (written twice, the second time with person* fields).
const declined = 'The tool call was declined: deploying needs approval.';
const declinedCall = { id: 'toolu_deploy', name: 'Bash', input: { command: 'npm run deploy' }, at: ts(0), message: declined, fromHost: false, madeElsewhere: false, markers: [] };
push({ ...base(), type: 'assistant', message: { model: 'claude-opus-5-5', id: 'msg_r3', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_deploy', name: 'Bash', input: { command: 'npm run deploy' } }], usage: { input_tokens: 5, output_tokens: 15, cache_read_input_tokens: 920 } }, uuid: uuid(), timestamp: ts() });
push({ type: 'declined-call', sessionId: SID, call: declinedCall });
push({ ...base(), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: declined, is_error: true, tool_use_id: 'toolu_deploy' }] }, uuid: uuid(), timestamp: ts(), toolUseResult: declined, toolDenialKind: 'automode-blocked' });
push({ type: 'declined-call', sessionId: SID, call: { ...declinedCall, personPostedAtMs: [], personSentAt: ts(0), personWroteAt: ts(0) } });

// System events: some shown, some skipped.
system('turn_duration', { durationMs: 41_000, messageCount: 4 });
system('away_summary', { content: 'While you were away: read the config loader.' });
system('informational', { level: 'notice', content: 'Plugin updated.', tag: 'plugin' });
system('local_command', { level: 'info', content: '<local-command-stdout>ok</local-command-stdout>', commandRun: '/status' });
system('stop_hook_summary', { level: 'suggestion', hookCount: 1, hookInfos: [], hookErrors: [], preventedContinuation: false, hasOutput: false });
system('scheduled_task_fire', { content: 'Scheduled task ran: nightly check.', taskId: 't1', cron: '0 3 * * *', prompt: 'check' });
system('bridge_status', { content: 'Connected.', url: 'https://example.com/bridge' });
system('model_refusal_fallback', { level: 'warning', content: 'The model declined; another model answered.', originalModel: 'claude-opus-5-5', fallbackModel: 'claude-opus-4-8', apiRefusalCategory: 'other' });
system('model_refusal_no_fallback', { level: 'warning', content: 'The model declined and no other model was tried.', originalModel: 'claude-opus-5-5', apiRefusalCategory: 'other' });
system('api_error', { level: 'error', error: { status: 529 }, retryInMs: 2000, retryAttempt: 2, maxRetries: 10 });

push({ ...base(), type: 'assistant', message: { model: 'claude-opus-5-5', id: 'msg_r2', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'The loader is tidy now.' }], usage: { input_tokens: 5, output_tokens: 12, cache_read_input_tokens: 950 } }, uuid: uuid(), timestamp: ts() });

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `${SID}.jsonl`), lines.join('\n') + '\n');
console.log('lines', lines.length);
