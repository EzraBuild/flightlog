import type { ExportOptions, ExportPreview } from '../core/export.js';
import { exportInWorker, type ExportFiles, type ExportResult } from './export.js';
import type { IndexEntry } from './index-store.js';

/** Finished exports are kept this long, so "Save" after the preview is instant. */
const KEEP_MS = 10 * 60_000;
/** Each one can be tens of megabytes. */
const KEEP = 2;

interface Job {
  print: string;
  result: Promise<ExportResult>;
  at: number;
}

export const optionsOf = (params: URLSearchParams): ExportOptions => ({
  redact: params.get('redact') !== '0',
  fileContents: params.get('files') !== '0',
  subagents: params.get('subagents') !== '0',
});

/** Builds exports for the local server, each in a worker, and keeps the last few. */
export class Exports {
  private readonly jobs = new Map<string, Job>();

  constructor(private readonly files: ExportFiles) {}

  run(key: string, entry: IndexEntry, opts: ExportOptions): Promise<ExportResult> {
    const id = `${key}?${JSON.stringify(opts)}`;
    const print = `${entry.file.size}:${entry.file.mtimeMs}`;
    const now = Date.now();
    for (const [k, j] of this.jobs) if (now - j.at > KEEP_MS) this.jobs.delete(k);
    const known = this.jobs.get(id);
    if (known && known.print === print) return known.result;
    const result = exportInWorker({ file: entry.file, opts, files: this.files });
    // A failed export can be tried again.
    result.catch(() => this.jobs.delete(id));
    this.jobs.delete(id);
    this.jobs.set(id, { print, at: now, result });
    while (this.jobs.size > KEEP) this.jobs.delete(this.jobs.keys().next().value!);
    return result;
  }

  async preview(key: string, entry: IndexEntry, opts: ExportOptions): Promise<ExportPreview> {
    return (await this.run(key, entry, opts)).preview;
  }
}
