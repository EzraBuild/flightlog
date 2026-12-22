import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { hooksCommand } from '../../src/cli/hooks-command';
import type { ToolStep } from '../../src/core/model';
import { handle, type Snapshot } from '../../src/hook/snapshot';
import { hooksInstalled, installHooks, uninstallHooks, type HookPaths } from '../../src/node/hooks';
import { attachSnapshots, snapshotChanges } from '../../src/node/snapshots';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-hooks-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function paths(settings?: object | string): HookPaths {
  const dir = path.join(tmp, `case-${++n}`);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'claude', 'settings.json');
  if (settings !== undefined) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof settings === 'string' ? settings : JSON.stringify(settings));
  }
  const script = path.join(dir, 'hook.mjs');
  writeFileSync(script, '// the hook');
  return { settings: file, home: path.join(dir, 'flightreel'), script };
}
const read = (p: HookPaths) =>
  JSON.parse(readFileSync(p.settings, 'utf8')) as Record<string, unknown>;

describe('installing the hooks', () => {
  const theirs = {
    model: 'opus',
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
    },
  };

  it('adds two hooks, keeps everything else, and backs the file up', () => {
    const p = paths(theirs);
    expect(hooksInstalled(p)).toBe(false);
    const { changed, backup } = installHooks(p);
    expect(changed).toBe(true);
    expect(JSON.parse(readFileSync(backup!, 'utf8'))).toEqual(theirs);
    const s = read(p) as typeof theirs & {
      hooks: Record<string, { hooks: { command: string }[] }[]>;
    };
    expect(s.model).toBe('opus');
    expect(s.hooks.Stop).toEqual(theirs.hooks.Stop);
    expect(s.hooks.PreToolUse).toHaveLength(2);
    expect(s.hooks.PreToolUse![0]).toEqual(theirs.hooks.PreToolUse[0]);
    const ours = s.hooks.PostToolUse![0]!.hooks[0]!;
    expect(ours).toMatchObject({ type: 'command', timeout: 30 });
    expect(ours.command).toMatch(/^node ".*\/flightreel\/hooks\/snapshot\.mjs"$/);
    expect(existsSync(path.join(p.home, 'hooks', 'snapshot.mjs'))).toBe(true);
    expect(hooksInstalled(p)).toBe(true);
  });

  it('adds them once, and removes exactly them again', () => {
    const p = paths(theirs);
    installHooks(p);
    expect(installHooks(p).changed).toBe(false);
    expect(uninstallHooks(p).changed).toBe(true);
    expect(read(p)).toEqual(theirs);
    expect(uninstallHooks(p).changed).toBe(false);
  });

  it('works without a settings file, and leaves no empty hooks behind', () => {
    const p = paths();
    expect(installHooks(p)).toMatchObject({ changed: true, backup: null });
    uninstallHooks(p);
    expect(read(p)).toEqual({});
  });

  it('never rewrites a settings file it cannot read', () => {
    const p = paths('{ "model": "opus", // a comment\n}');
    expect(() => installHooks(p)).toThrow(/not valid JSON/);
    expect(readFileSync(p.settings, 'utf8')).toContain('// a comment');
    const lines: string[] = [];
    expect(
      hooksCommand(['install'], p, { out: (l) => lines.push(l), err: (l) => lines.push(l) }),
    ).toBe(1);
    expect(lines[0]).toMatch(/left as it is/);
  });

  it('says what it did on the command line', () => {
    const p = paths(theirs);
    const lines: string[] = [];
    const say = { out: (l: string) => lines.push(l), err: (l: string) => lines.push(l) };
    expect(hooksCommand(['install'], p, say)).toBe(0);
    expect(lines.join('\n')).toMatch(/Hooks added[\s\S]*previous settings[\s\S]*hooks uninstall/);
    lines.length = 0;
    expect(hooksCommand(['status'], p, say)).toBe(0);
    expect(lines[0]).toMatch(/^Installed/);
    expect(hooksCommand(['nonsense'], p, say)).toBe(2);
  });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

describe('the snapshot hook', () => {
  function repo(): string {
    const dir = path.join(tmp, `repo-${++n}`);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    git(dir, 'init', '-q');
    writeFileSync(path.join(dir, 'src', 'a.txt'), 'one\ntwo\nthree\n');
    writeFileSync(path.join(dir, 'old.txt'), 'remove me\n');
    writeFileSync(path.join(dir, '.gitignore'), 'build/\n');
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'start');
    // Something staged and something stashed, which must stay as they are.
    writeFileSync(path.join(dir, 'staged.txt'), 'staged\n');
    git(dir, 'add', 'staged.txt');
    return dir;
  }
  const call = (event: string, cwd: string, home: string, tool = 'Bash', id = 'toolu_1') =>
    handle(
      { hook_event_name: event, tool_name: tool, tool_use_id: id, session_id: 'sess-1', cwd },
      home,
    );

  it('records what a command changed, without touching the index', () => {
    const dir = repo();
    const home = path.join(tmp, `home-${n}`);
    const statusBefore = git(dir, 'status', '--porcelain');
    call('PreToolUse', path.join(dir, 'src'), home);
    // What a command might do: edit, create, delete, and write ignored build output.
    writeFileSync(path.join(dir, 'src', 'a.txt'), 'one\n2\nthree\nfour\n');
    writeFileSync(path.join(dir, 'new.txt'), 'hello\n');
    rmSync(path.join(dir, 'old.txt'));
    mkdirSync(path.join(dir, 'build'));
    writeFileSync(path.join(dir, 'build', 'out.js'), 'x');
    call('PostToolUse', path.join(dir, 'src'), home);

    const folder = path.join(home, 'snapshots', 'sess-1');
    expect(readdirSync(folder)).toEqual(['toolu_1.json']);
    // Diffs of the user's code: no other account on the computer may read them.
    if (process.platform !== 'win32') {
      expect(statSync(folder).mode & 0o777).toBe(0o700);
      expect(statSync(path.join(folder, 'toolu_1.json')).mode & 0o777).toBe(0o600);
    }
    const s = JSON.parse(readFileSync(path.join(folder, 'toolu_1.json'), 'utf8')) as Snapshot;
    const changes = snapshotChanges(s);
    const byFile = Object.fromEntries(
      changes.map((c) => [c.path.split('/').pop(), [c.op, c.added, c.removed]]),
    );
    expect(byFile).toEqual({
      'a.txt': ['modify', 2, 1],
      'new.txt': ['create', 1, 0],
      'old.txt': ['delete', 0, 1],
    });
    expect(changes[0]!.path.startsWith(s.root)).toBe(true);
    // The real index has the same staged file and nothing more.
    expect(git(dir, 'diff', '--cached', '--name-only').trim()).toBe('staged.txt');
    expect(git(dir, 'stash', 'list')).toBe('');
    expect(git(dir, 'status', '--porcelain')).not.toBe(statusBefore); // The files did change.
  });

  it('records nothing when nothing changed, outside git, or for other tools', () => {
    const dir = repo();
    const home = path.join(tmp, `home-${n}`);
    call('PreToolUse', dir, home);
    call('PostToolUse', dir, home);
    expect(readdirSync(path.join(home, 'snapshots', 'sess-1'))).toEqual([]);
    const plain = path.join(tmp, `plain-${n}`);
    mkdirSync(plain);
    call('PreToolUse', plain, home, 'Bash', 'toolu_2');
    call('PostToolUse', plain, home, 'Bash', 'toolu_2');
    call('PreToolUse', dir, home, 'Edit', 'toolu_3');
    expect(readdirSync(path.join(home, 'snapshots', 'sess-1'))).toEqual([]);
    // Ids end up in file names: anything odd is ignored.
    handle(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_use_id: '../x',
        session_id: 's',
        cwd: dir,
      },
      home,
    );
    expect(existsSync(path.join(home, 'snapshots', 's'))).toBe(false);
  });
});

describe('attaching recorded changes', () => {
  const bash = (toolId: string): ToolStep => ({
    kind: 'tool',
    id: toolId,
    ts: null,
    toolId,
    name: 'Bash',
    category: 'bash',
    title: 'make',
    input: { text: '' },
    status: 'ok',
    changes: [],
  });

  it('adds them to the shell steps they belong to, also in subagents', () => {
    const home = path.join(tmp, 'attach');
    const folder = path.join(home, 'snapshots', 'sess');
    mkdirSync(folder, { recursive: true });
    const patch = [
      'diff --git a/a.txt b/a.txt',
      '--- a/a.txt',
      '+++ b/a.txt',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      '',
    ].join('\n');
    const snap = (toolUseId: string, extra: Partial<Snapshot> = {}): Snapshot => ({
      version: 1,
      toolUseId,
      root: '/repo',
      before: 'a',
      after: 'b',
      patch,
      numstat: '1\t1\ta.txt\n',
      at: 0,
      ...extra,
    });
    writeFileSync(path.join(folder, 't1.json'), JSON.stringify(snap('t1')));
    writeFileSync(
      path.join(folder, 't2.json'),
      JSON.stringify(snap('t2', { patch: '', numstat: '5\t0\tbig.bin\n' })),
    );
    writeFileSync(path.join(folder, 'broken.json'), '{');
    const inner = bash('t2');
    const host: ToolStep = {
      ...bash('h'),
      category: 'agent',
      subagent: { agentId: 'a', label: '', link: 'result', steps: [inner] },
    };
    const steps = [bash('t1'), host, bash('t3')];
    attachSnapshots(steps, 'sess', home);
    expect((steps[0] as ToolStep).changes).toMatchObject([
      { path: '/repo/a.txt', op: 'modify', added: 1, removed: 1, source: 'snapshot' },
    ]);
    expect((host.subagent!.steps[0] as ToolStep).changes).toMatchObject([
      { path: '/repo/big.bin', added: 5, statsOnly: true },
    ]);
    // Replaced, not changed: a parser that reads on keeps its own steps as they were.
    expect(inner.changes).toEqual([]);
    expect((steps[2] as ToolStep).changes).toEqual([]);
    // Twice changes nothing: a file is never listed twice.
    attachSnapshots(steps, 'sess', home);
    expect((steps[0] as ToolStep).changes).toHaveLength(1);
  });
});

describe('leftovers', () => {
  it('clears a "before" whose command never ran, after an hour', () => {
    const dir = path.join(tmp, `repo-stale`);
    mkdirSync(dir);
    git(dir, 'init', '-q');
    writeFileSync(path.join(dir, 'a.txt'), 'a\n');
    const home = path.join(tmp, 'home-stale');
    const folder = path.join(home, 'snapshots', 'sess');
    const ask = (event: string, id: string) =>
      handle(
        {
          hook_event_name: event,
          tool_name: 'Bash',
          tool_use_id: id,
          session_id: 'sess',
          cwd: dir,
        },
        home,
      );
    ask('PreToolUse', 'refused');
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    utimesSync(path.join(folder, 'refused.pre.json'), old, old);
    ask('PreToolUse', 'next');
    expect(readdirSync(folder)).toEqual(['next.pre.json']);
  });
});
