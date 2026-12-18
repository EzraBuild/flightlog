/**
 * Path helpers that work on paths from any OS, independent of the OS we run on.
 * Logs recorded on Windows can be viewed on macOS and the other way round.
 */

const isWinAbs = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\');

/** Normalize separators to `/` and drop trailing slashes. Keeps drive letters. */
export function normalizePath(p: string): string {
  let out = p.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(out)) out = out[0]!.toUpperCase() + out.slice(1);
  if (out.length > 1 && out.endsWith('/') && !/^[A-Z]:\/$/.test(out)) out = out.replace(/\/+$/, '');
  return out;
}

export function isAbsolutePath(p: string): boolean {
  // `~` stands for the home folder in redacted logs.
  return p.startsWith('/') || p === '~' || p.startsWith('~/') || isWinAbs(p);
}

/** Case-insensitive comparison for Windows-style paths, exact otherwise. */
function samePrefix(path: string, prefix: string): boolean {
  if (/^[A-Z]:\//.test(prefix)) return path.toLowerCase().startsWith(prefix.toLowerCase());
  return path.startsWith(prefix);
}

/**
 * Show `p` relative to `cwd` when it lives inside it. Returns a normalized path.
 * Paths outside `cwd` stay absolute.
 */
export function relativeTo(p: string, cwd: string | null | undefined): string {
  const np = normalizePath(p);
  if (!cwd || !isAbsolutePath(np)) return np;
  const nc = normalizePath(cwd);
  if (np.length > nc.length && samePrefix(np, nc + '/')) return np.slice(nc.length + 1);
  if (np.length === nc.length && samePrefix(np, nc)) return '.';
  return np;
}

/** Resolve a possibly relative path against cwd. Returns a normalized absolute path when possible. */
export function resolveAgainst(p: string, cwd: string | null | undefined): string {
  const np = normalizePath(p);
  if (isAbsolutePath(np) || !cwd) return np;
  const parts = normalizePath(cwd).split('/');
  for (const seg of np.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 1) parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

export function basename(p: string): string {
  const np = normalizePath(p);
  const i = np.lastIndexOf('/');
  return i === -1 ? np : np.slice(i + 1);
}
