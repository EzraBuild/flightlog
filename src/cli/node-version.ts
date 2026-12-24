/** The oldest Node.js that Flightreel runs on. Keep it equal to `engines.node` in package.json. */
export const MIN_NODE = '22.18.0';

/** True when `version` (like "20.11.1" or "v20.11.1") is older than `min`. An unknown form is not too old. */
export function tooOld(version: string, min = MIN_NODE): boolean {
  const have = version.replace(/^v/, '').split('.');
  const need = min.split('.');
  for (let i = 0; i < 3; i++) {
    const a = Number.parseInt(have[i] ?? '0', 10);
    const b = Number.parseInt(need[i] ?? '0', 10);
    if (Number.isNaN(a)) return false;
    if (a !== b) return a < b;
  }
  return false;
}
