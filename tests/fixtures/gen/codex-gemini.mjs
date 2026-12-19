// Generates synthetic Codex and Gemini fixtures. Shapes from real logs and the CLIs' sources; content is fake.
import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[2];
let t = Date.parse('2026-11-03T14:00:00.000Z');
const ts = (s = 3) => new Date((t += s * 1000)).toISOString();

// ---- Codex, current format (0.116) ----
const CID = '019a0000-1111-7222-8333-944455556666';
const cwd = 'C:\\Users\\dev\\projects\\shop';
const L = [];
const rec = (type, payload, s) => L.push(JSON.stringify({ timestamp: ts(s), type, payload }));
rec('session_meta', { id: CID, timestamp: ts(0), cwd, originator: 'codex_cli_rs', cli_version: '0.116.0', source: 'cli', model_provider: 'openai', base_instructions: { text: 'You are Codex.' }, git: { commit_hash: 'abc123', branch: 'feature/cart', repository_url: 'https://github.com/acme/shop' } });
rec('event_msg', { type: 'task_started', turn_id: 't1', model_context_window: 258400 });
rec('response_item', { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<permissions instructions>...' }] });
rec('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n  <cwd>C:\\Users\\dev\\projects\\shop</cwd>\n</environment_context>' }] });
rec('turn_context', { turn_id: 't1', cwd, current_date: '2026-11-03', approval_policy: 'on-request', sandbox_policy: { type: 'workspace-write' }, model: 'gpt-5.3-codex', effort: 'high', summary: 'auto' });
rec('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix the cart total rounding bug' }] });
rec('event_msg', { type: 'user_message', message: 'Fix the cart total rounding bug', images: [], local_images: [], text_elements: [] }, 0);
rec('event_msg', { type: 'token_count', info: null, rate_limits: { primary: null } });
rec('response_item', { type: 'reasoning', summary: [], content: null, encrypted_content: 'gAAAA' });
rec('response_item', { type: 'reasoning', summary: [{ type: 'summary_text', text: '**Inspecting cart code**' }], content: null, encrypted_content: 'gAAAA' });
rec('response_item', { type: 'function_call', name: 'shell_command', arguments: JSON.stringify({ command: 'rg -n "total" src/cart.ts', workdir: cwd }), call_id: 'call_1' });
rec('event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: 11190, cached_input_tokens: 8960, output_tokens: 260, reasoning_output_tokens: 159, total_tokens: 11450 }, last_token_usage: { input_tokens: 11190, cached_input_tokens: 8960, output_tokens: 260, reasoning_output_tokens: 159, total_tokens: 11450 }, model_context_window: 258400 } }, 0);
// Duplicate token_count event (Codex sometimes repeats it): must not double count.
rec('event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: 11190, cached_input_tokens: 8960, output_tokens: 260, reasoning_output_tokens: 159, total_tokens: 11450 }, last_token_usage: { input_tokens: 11190, cached_input_tokens: 8960, output_tokens: 260, reasoning_output_tokens: 159, total_tokens: 11450 } } }, 0);
rec('response_item', { type: 'function_call_output', call_id: 'call_1', output: 'Exit code: 0\nWall time: 0.4 seconds\nOutput:\n12:  return Math.round(total);\n' });
rec('event_msg', { type: 'exec_command_end', call_id: 'call_1', turn_id: 't1', command: ['pwsh', '-Command', 'rg -n "total" src/cart.ts'], cwd, stdout: '', stderr: '', aggregated_output: '12:  return Math.round(total);\n', exit_code: 0, duration: { secs: 0, nanos: 400000000 }, status: 'completed' }, 0);
rec('response_item', { type: 'custom_tool_call', status: 'completed', call_id: 'call_2', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/cart.ts\n@@\n-  return Math.round(total);\n+  return Math.round(total * 100) / 100;\n*** End Patch\n' });
rec('response_item', { type: 'custom_tool_call_output', call_id: 'call_2', output: JSON.stringify({ output: 'Success. Updated the following files:\nM src/cart.ts\n', metadata: { exit_code: 0, duration_seconds: 0.1 } }) });
rec('event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: 23000, cached_input_tokens: 20000, output_tokens: 400, reasoning_output_tokens: 200, total_tokens: 23400 }, last_token_usage: { input_tokens: 11810, cached_input_tokens: 11040, output_tokens: 140, reasoning_output_tokens: 41, total_tokens: 11950 } } }, 0);
rec('response_item', { type: 'function_call', name: 'shell_command', arguments: JSON.stringify({ command: 'npm test', workdir: cwd }), call_id: 'call_3' });
rec('response_item', { type: 'function_call_output', call_id: 'call_3', output: 'Exit code: 1\nWall time: 2.1 seconds\nOutput:\nFAIL cart.test.ts\n' });
rec('response_item', { type: 'function_call', name: 'update_plan', arguments: JSON.stringify({ plan: [{ step: 'Fix rounding', status: 'completed' }] }), call_id: 'call_4' });
rec('response_item', { type: 'function_call_output', call_id: 'call_4', output: 'Plan updated' });
rec('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Rounding now keeps cents. One test still fails.' }], phase: 'final_answer' });
rec('event_msg', { type: 'agent_message', message: 'Rounding now keeps cents. One test still fails.', phase: 'final_answer' }, 0);
rec('response_item', { type: 'quantum_call', foo: 1 });
L.push('{"timestamp":"2026-11-03T14:09:00.000Z","type":"event_msg","payload":{"type":"tok');
rec('event_msg', { type: 'turn_aborted', turn_id: 't2', reason: 'interrupted' });
rec('event_msg', { type: 'entered_review_mode', target: 'uncommitted changes' });
rec('event_msg', { type: 'exited_review_mode', review_output: null });
rec('event_msg', { type: 'task_complete', turn_id: 't1', last_agent_message: 'done' });
fs.writeFileSync(path.join(root, 'codex/2026/11/03', `rollout-2026-11-03T14-00-00-${CID}.jsonl`), L.join('\n') + '\n');

// ---- Codex, legacy format (no envelope) ----
const LID = '0196aaaa-bbbb-7ccc-8ddd-eeeeffff0000';
const O = [];
O.push(JSON.stringify({ id: LID, timestamp: '2025-05-01T10:00:00.000Z', instructions: null }));
O.push(JSON.stringify({ record_type: 'state' }));
O.push(JSON.stringify({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'List the files' }] }));
O.push(JSON.stringify({ type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'ls -la'], workdir: '/home/dev/old' }), call_id: 'call_a' }));
O.push(JSON.stringify({ type: 'function_call_output', call_id: 'call_a', output: JSON.stringify({ output: 'README.md\n', metadata: { exit_code: 0, duration_seconds: 0.05 } }) }));
O.push(JSON.stringify({ type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['apply_patch', '*** Begin Patch\n*** Add File: NOTES.md\n+hello\n*** End Patch'] }), call_id: 'call_b' }));
O.push(JSON.stringify({ type: 'function_call_output', call_id: 'call_b', output: JSON.stringify({ output: 'Done!', metadata: { exit_code: 0, duration_seconds: 0.01 } }) }));
O.push(JSON.stringify({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'There is one file.' }] }));
fs.writeFileSync(path.join(root, 'codex/2025/05/01', `rollout-2025-05-01T10-00-00-${LID}.jsonl`), O.join('\n') + '\n');

// ---- Gemini, legacy JSON ----
const legacy = {
  sessionId: 'gem-legacy-0001', projectHash: '9f8e7d6c5b4a', startTime: '2026-10-01T08:00:00.000Z', lastUpdated: '2026-10-01T08:05:00.000Z',
  messages: [
    { id: 'g1', timestamp: '2026-10-01T08:00:00.000Z', type: 'user', content: [{ text: 'Rename the helper to formatPrice' }] },
    { id: 'g2', timestamp: '2026-10-01T08:00:10.000Z', type: 'gemini', content: 'Renaming it now.', model: 'gemini-3-pro',
      thoughts: [{ subject: 'Plan', description: 'Find usages first', timestamp: '2026-10-01T08:00:05.000Z' }],
      tokens: { input: 5000, output: 120, cached: 3000, thoughts: 80, tool: 0, total: 5200 },
      toolCalls: [
        { id: 'tc1', name: 'run_shell_command', args: { command: 'grep -rn fmt src' }, status: 'success', timestamp: '2026-10-01T08:00:12.000Z', result: [{ functionResponse: { id: 'tc1', name: 'run_shell_command', response: { output: 'src/a.ts:1:fmt' } } }], resultDisplay: 'src/a.ts:1:fmt' },
        { id: 'tc2', name: 'replace', args: { file_path: '/home/dev/store/src/a.ts', old_string: 'fmt', new_string: 'formatPrice' }, status: 'success', timestamp: '2026-10-01T08:00:20.000Z', result: [{ functionResponse: { id: 'tc2', name: 'replace', response: { output: 'Successfully modified file' } } }], resultDisplay: { fileDiff: '--- a.ts\n+++ a.ts\n@@ -1 +1 @@\n-fmt\n+formatPrice\n', fileName: 'a.ts', filePath: '/home/dev/store/src/a.ts', originalContent: 'fmt\n', newContent: 'formatPrice\n' } },
        { id: 'tc3', name: 'run_shell_command', args: { command: 'npm run lint' }, status: 'error', timestamp: '2026-10-01T08:00:30.000Z', result: [{ functionResponse: { id: 'tc3', name: 'run_shell_command', response: { error: 'lint failed' } } }] },
      ] },
    { id: 'g3', timestamp: '2026-10-01T08:01:00.000Z', type: 'error', content: 'Quota exceeded, retrying' },
  ],
};
fs.writeFileSync(path.join(root, 'gemini/9f8e7d6c5b4a/chats', 'session-2026-10-01T08-00-gemleg01.json'), JSON.stringify(legacy, null, 2));

// ---- Gemini, JSONL with patch and rewind ----
const G = [];
G.push(JSON.stringify({ sessionId: 'gem-jsonl-0002', projectHash: '9f8e7d6c5b4a', startTime: '2026-11-05T12:00:00.000Z', lastUpdated: '2026-11-05T12:00:00.000Z', kind: 'main' }));
G.push(JSON.stringify({ id: 'j1', timestamp: '2026-11-05T12:00:01.000Z', type: 'user', content: [{ text: 'first try' }] }));
G.push(JSON.stringify({ id: 'j2', timestamp: '2026-11-05T12:00:02.000Z', type: 'gemini', content: 'abandoned answer', model: 'gemini-3-flash' }));
G.push(JSON.stringify({ $rewindTo: 'j1' }));
G.push(JSON.stringify({ id: 'j3', timestamp: '2026-11-05T12:01:00.000Z', type: 'user', content: [{ text: 'Add a dark mode toggle' }] }));
G.push(JSON.stringify({ id: 'j4', timestamp: '2026-11-05T12:01:05.000Z', type: 'gemini', content: '', model: 'gemini-3-flash', toolCalls: [{ id: 'w1', name: 'write_file', args: { file_path: '/home/dev/store/src/theme.ts', content: 'export const dark = true;\n' }, status: 'executing', timestamp: '2026-11-05T12:01:06.000Z' }] }));
G.push(JSON.stringify({ $patch: { id: 'j4', toolCalls: [{ id: 'w1', result: [{ functionResponse: { id: 'w1', name: 'write_file', response: { output: 'Created file' } } }] }] } }));
G.push(JSON.stringify({ id: 'j4', timestamp: '2026-11-05T12:01:05.000Z', type: 'gemini', content: 'Added the toggle.', model: 'gemini-3-flash', tokens: { input: 900, output: 40, cached: 0, thoughts: 0, tool: 0, total: 940 }, toolCalls: [{ id: 'w1', name: 'write_file', args: { file_path: '/home/dev/store/src/theme.ts', content: 'export const dark = true;\n' }, status: 'success', timestamp: '2026-11-05T12:01:06.000Z', result: [{ functionResponse: { id: 'w1', name: 'write_file', response: { output: 'Created file' } } }], resultDisplay: { fileDiff: '--- theme.ts\n+++ theme.ts\n@@ -0,0 +1 @@\n+export const dark = true;\n', fileName: 'theme.ts', filePath: '/home/dev/store/src/theme.ts', originalContent: null, newContent: 'export const dark = true;\n', isNewFile: true } }] }));
G.push(JSON.stringify({ $set: { summary: 'Dark mode toggle', lastUpdated: '2026-11-05T12:02:00.000Z' } }));
fs.writeFileSync(path.join(root, 'gemini/9f8e7d6c5b4a/chats', 'session-2026-11-05T12-00-gemjsonl.jsonl'), G.join('\n') + '\n');
console.log('ok');
