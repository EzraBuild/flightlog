import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { AgentInfo } from '../core/api.js';
import {
  exportName,
  fillTemplate,
  languagesOf,
  withoutFileContents,
  type ExportData,
  type ExportOptions,
  type ExportPreview,
} from '../core/export.js';
import type { Step } from '../core/model.js';
import { redactSession } from '../core/redact/redact.js';
import { VERSION } from '../core/version.js';
import { sessionKey } from './api.js';
import type { SessionFile } from './discover.js';
import { OpenSession } from './open.js';

/** Built files the export needs: the viewer as one page, and the code grammars. */
export interface ExportFiles {
  template: string;
  grammars: string;
  /** Built worker script. Without it, the export runs in this thread. */
  worker?: string;
  /** Built worker that reads subagent transcripts. Without it, they are read one by one. */
  agentWorker?: string;
}

export const exportFiles = (dist: string): ExportFiles => ({
  template: path.join(dist, 'export', 'index.html'),
  grammars: path.join(dist, 'grammars'),
  worker: path.join(dist, 'export-worker.mjs'),
  agentWorker: path.join(dist, 'agent-worker.mjs'),
});

export interface ExportResult {
  html: string;
  /** A file name made from the title, after redaction. */
  name: string;
  preview: ExportPreview;
}

const MAX_ENV_FILES = 20;
const MAX_ENV_BYTES = 256 * 1024;
const ENV_FILE = /^\.env(?:$|[.\w-])/;
const ENV_LINE = /^\s*(?:export\s+)?[A-Za-z_][\w.]*\s*=\s*(.*?)\s*$/;

/**
 * Values in the project's .env files. The redaction removes them wherever they
 * appear in the log, also where nothing about them looks secret.
 */
export async function envSecrets(dirs: readonly string[]): Promise<string[]> {
  const values = new Set<string>();
  let files = 0;
  for (const dir of new Set(dirs)) {
    let names: string[];
    try {
      names = (await readdir(dir)).filter((n) => ENV_FILE.test(n));
    } catch {
      continue; // The project moved, or this computer never had it.
    }
    for (const name of names) {
      if (files++ >= MAX_ENV_FILES) return [...values];
      const file = path.join(dir, name);
      try {
        const info = await stat(file);
        if (!info.isFile() || info.size > MAX_ENV_BYTES) continue;
        for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
          const raw = ENV_LINE.exec(line)?.[1];
          if (!raw || raw.startsWith('#')) continue;
          const value = raw.replace(/^(["'`])(.*)\1$/, '$2').trim();
          if (value.length >= 8) values.add(value);
        }
      } catch {
        // Unreadable: nothing to add.
      }
    }
  }
  return [...values];
}

function username(): string | undefined {
  try {
    return os.userInfo().username;
  } catch {
    return undefined;
  }
}

function countSteps(steps: readonly Step[]): { steps: number; subagents: number } {
  let n = 0;
  let subagents = 0;
  for (const s of steps) {
    n++;
    if (s.kind === 'tool' && s.subagent) {
      subagents++;
      const inner = countSteps(s.subagent.steps);
      n += inner.steps;
      subagents += inner.subagents;
    }
  }
  return { steps: n, subagents };
}

async function grammarsFor(steps: readonly Step[], dir: string): Promise<ExportData['grammars']> {
  const out: ExportData['grammars'] = {};
  for (const lang of languagesOf(steps)) {
    try {
      out[lang] = JSON.parse(await readFile(path.join(dir, `${lang}.json`), 'utf8')) as unknown[];
    } catch {
      // Without its grammar, the code shows in one colour.
    }
  }
  return out;
}

/** Build the single HTML file for one session. */
export async function buildExport(
  file: SessionFile,
  opts: ExportOptions,
  files: ExportFiles,
): Promise<ExportResult> {
  const start = performance.now();
  const template = await readFile(files.template, 'utf8');
  const open = await OpenSession.open(file);
  const agents: Record<string, AgentInfo> = {};
  let leftOut = 0;
  if (opts.subagents === false) {
    for (const id of open.parents().keys()) agents[id] = { parent: null, stats: null };
    leftOut = open.parents().size;
  } else await open.loadAll(files.agentWorker);

  // Where the log is on this computer is nobody else's business.
  let session = { ...open.session, meta: { ...open.session.meta, file: '' } };
  let findings: ExportPreview['findings'] = [];
  const redact = opts.redact !== false;
  if (redact) {
    const knownSecrets = await envSecrets(session.meta.cwds);
    const user = username();
    ({ session, findings } = redactSession(
      session,
      user ? { knownSecrets, username: user } : { knownSecrets },
    ));
  }
  if (opts.fileContents === false) session = withoutFileContents(session);

  const data: ExportData = {
    version: VERSION,
    exportedAt: Date.now(),
    detail: {
      key: sessionKey(file.file),
      session,
      agents,
      home: redact ? '~' : os.homedir(),
    },
    grammars: await grammarsFor(session.steps, files.grammars),
    redacted: redact,
    removed: findings.reduce((n, f) => n + f.count, 0),
    fileContents: opts.fileContents !== false,
    subagentsLeftOut: leftOut,
  };
  const html = fillTemplate(template, data);
  const counted = countSteps(session.steps);
  return {
    html,
    name: exportName(session),
    preview: {
      findings,
      bytes: Buffer.byteLength(html),
      steps: counted.steps,
      subagents: counted.subagents + leftOut,
      subagentsLeftOut: leftOut,
      ms: Math.round(performance.now() - start),
    },
  };
}

export interface ExportJob {
  file: SessionFile;
  opts: ExportOptions;
  files: ExportFiles;
}
export type ExportReply = { result: ExportResult } | { error: string };

/**
 * Build an export in a worker thread, so a huge session does not stop the server
 * from answering. Runs in this thread when there is no built worker (tests, dev).
 */
export function exportInWorker(job: ExportJob): Promise<ExportResult> {
  const { worker } = job.files;
  if (!worker || !existsSync(worker)) return buildExport(job.file, job.opts, job.files);
  return new Promise((resolve, reject) => {
    const w = new Worker(worker);
    w.once('message', (reply: ExportReply) => {
      void w.terminate();
      if ('result' in reply) resolve(reply.result);
      else reject(new Error(reply.error));
    });
    w.once('error', reject);
    w.once('exit', (code) => reject(new Error(`The export stopped (exit code ${code}).`)));
    w.postMessage(job);
  });
}
