import type { RowTotals, SessionRow } from '../../core/api';
import { AGENT_LABEL, type AgentKind } from '../../core/model';
import { normalizePath } from '../../core/paths';

/** Filtering, sorting and adding up the session list. No UI in here. */

export const SORTS = {
  date: 'Last active',
  active: 'Active time',
  tokens: 'Tokens',
  cost: 'Est. cost',
  lines: 'Lines changed',
  commands: 'Commands',
  errors: 'Errors',
  title: 'Title',
} as const;
export type SortKey = keyof typeof SORTS;

export interface View {
  agent: AgentKind | 'all';
  /** Project id, or null for all projects. */
  project: string | null;
  text: string;
  sort: SortKey;
  desc: boolean;
}

export const DEFAULT_VIEW: View = {
  agent: 'all',
  project: null,
  text: '',
  sort: 'date',
  desc: true,
};

export const isFiltered = (v: View): boolean =>
  v.agent !== 'all' || v.project !== null || v.text.trim() !== '';

/** Sessions belong to the folder they ran in. Windows paths ignore upper and lower case. */
export function projectId(row: Pick<SessionRow, 'cwd'>): string {
  if (!row.cwd) return '';
  const p = normalizePath(row.cwd);
  return /^[A-Z]:\//.test(p) ? p.toLowerCase() : p;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  count: number;
}

/** Projects, most recently used first. Equal folder names get their parent folder too. */
export function listProjects(rows: SessionRow[]): Project[] {
  const byId = new Map<string, Project & { last: number }>();
  for (const row of rows) {
    const id = projectId(row);
    const path = row.cwd ? normalizePath(row.cwd) : '';
    const p = byId.get(id) ?? { id, name: '', path, count: 0, last: 0 };
    p.count++;
    p.last = Math.max(p.last, row.endedAt ?? 0);
    byId.set(id, p);
  }
  const projects = [...byId.values()].sort((a, b) => b.last - a.last);
  const tail = (path: string, parts: number) => path.split('/').slice(-parts).join('/') || path;
  const times = new Map<string, number>();
  for (const p of projects) times.set(tail(p.path, 1), (times.get(tail(p.path, 1)) ?? 0) + 1);
  return projects.map(({ last: _last, ...p }) => ({
    ...p,
    name: p.id === '' ? 'No folder' : tail(p.path, times.get(tail(p.path, 1))! > 1 ? 2 : 1),
  }));
}

const haystack = (row: SessionRow): string =>
  [row.title, row.cwd ?? '', row.branch ?? '', AGENT_LABEL[row.agent], ...row.models]
    .join('\n')
    .toLowerCase();

const lines = (t: RowTotals) => t.added + t.removed;

/** Value to sort by. Null (not known yet) always goes last. */
function sortValue(row: SessionRow, key: SortKey): number | string | null {
  const t = row.totals;
  switch (key) {
    case 'date':
      return row.endedAt;
    case 'title':
      return row.title.toLowerCase();
    case 'active':
      return t && t.activeMs;
    case 'tokens':
      return t && t.tokens;
    case 'cost':
      return t && (t.costUsd === 0 && t.unpriced > 0 ? null : t.costUsd);
    case 'lines':
      return t && lines(t);
    case 'commands':
      return t && t.commands;
    case 'errors':
      return t && t.errors;
  }
}

export function applyView(rows: SessionRow[], v: View): SessionRow[] {
  const words = v.text.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = rows.filter((row) => {
    if (v.agent !== 'all' && row.agent !== v.agent) return false;
    if (v.project !== null && projectId(row) !== v.project) return false;
    if (words.length === 0) return true;
    const text = haystack(row);
    return words.every((w) => text.includes(w));
  });
  const direction = v.desc ? -1 : 1;
  return kept
    .map((row) => ({ row, value: sortValue(row, v.sort) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value !== b.value) return a.value === null ? 1 : -1;
      } else if (a.value !== b.value) {
        return a.value < b.value ? -direction : direction;
      }
      return (b.row.endedAt ?? 0) - (a.row.endedAt ?? 0);
    })
    .map((x) => x.row);
}

export interface Sum {
  activeMs: number;
  tokens: number;
  costUsd: number;
  unpriced: number;
  added: number;
  removed: number;
  /** Sessions whose totals are not known yet. */
  missing: number;
}

export function sumTotals(rows: SessionRow[]): Sum {
  const sum: Sum = {
    activeMs: 0,
    tokens: 0,
    costUsd: 0,
    unpriced: 0,
    added: 0,
    removed: 0,
    missing: 0,
  };
  for (const { totals } of rows) {
    if (!totals) {
      sum.missing++;
      continue;
    }
    sum.activeMs += totals.activeMs;
    sum.tokens += totals.tokens;
    sum.costUsd += totals.costUsd;
    sum.unpriced += totals.unpriced;
    sum.added += totals.added;
    sum.removed += totals.removed;
  }
  return sum;
}
