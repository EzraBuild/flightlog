import { createReadStream } from 'node:fs';

const NL = 0x0a;
const decoder = new TextDecoder('utf-8');

export interface LineSink {
  /** Return true to skip a line without decoding it. Gets the first 96 bytes as latin1. */
  skipByPrefix?(prefix: string): boolean;
  push(line: string, lineNo: number): void;
}

export interface ReadResult {
  /** Bytes consumed, up to and including the last complete line. */
  bytes: number;
  /** Number of the last line read. */
  lines: number;
}

export interface ReadOptions {
  /** Number of the first line read, when reading on from an earlier read. Default 1. */
  firstLine?: number;
  /** Leave out a last line without a newline: the agent may be writing it right now. */
  completeOnly?: boolean;
}

/**
 * Stream a JSONL file line by line without loading it whole (logs can be
 * hundreds of MB). A trailing line without a newline is still processed:
 * it may be the line the agent is writing right now, and a parse failure
 * there is reported as a corrupt line by the parser, not a crash.
 */
export async function readLines(
  file: string,
  sink: LineSink,
  start = 0,
  maxBytes = Infinity,
  opts: ReadOptions = {},
): Promise<ReadResult> {
  const end = start + maxBytes - 1; // inclusive
  const stream = createReadStream(file, { start, end, highWaterMark: 1 << 20 });
  let pending: Buffer[] = [];
  let lineNo = (opts.firstLine ?? 1) - 1;
  let consumed = start;

  const emit = (buf: Buffer) => {
    lineNo++;
    let end = buf.length;
    if (end > 0 && buf[end - 1] === 0x0d) end--; // CRLF
    if (end === 0) return;
    if (sink.skipByPrefix && sink.skipByPrefix(buf.toString('latin1', 0, Math.min(end, 96))))
      return;
    sink.push(decoder.decode(buf.subarray(0, end)), lineNo);
  };

  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let from = 0;
    let nl = chunk.indexOf(NL, from);
    while (nl !== -1) {
      const piece = chunk.subarray(from, nl);
      if (pending.length) {
        // A line that started in an earlier chunk: its bytes there count too.
        for (const p of pending) consumed += p.length;
        pending.push(piece);
        emit(Buffer.concat(pending));
        pending = [];
      } else emit(piece);
      consumed += nl - from + 1;
      from = nl + 1;
      nl = chunk.indexOf(NL, from);
    }
    if (from < chunk.length) pending.push(chunk.subarray(from));
  }
  if (pending.length && !opts.completeOnly) {
    const last = Buffer.concat(pending);
    emit(last);
    // Not counted as consumed: an incremental reader will re-read it once complete.
  }
  return { bytes: consumed, lines: lineNo };
}
