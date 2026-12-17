/** File type to grammar. Grammar names are the ones Shiki uses. */

const BY_EXTENSION: Record<string, string> = {
  // One grammar reads all four. TSX is a superset of what appears in real files.
  ts: 'tsx',
  mts: 'tsx',
  cts: 'tsx',
  tsx: 'tsx',
  js: 'tsx',
  mjs: 'tsx',
  cjs: 'tsx',
  jsx: 'tsx',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  css: 'css',
  scss: 'scss',
  html: 'html',
  htm: 'html',
  svg: 'xml',
  xml: 'xml',
  xaml: 'xml',
  csproj: 'xml',
  vue: 'vue',
  svelte: 'svelte',
  astro: 'astro',
  py: 'python',
  pyi: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  lua: 'lua',
  dart: 'dart',
  sql: 'sql',
  prisma: 'prisma',
  graphql: 'graphql',
  gql: 'graphql',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  md: 'markdown',
  mdx: 'markdown',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  ps1: 'powershell',
  psm1: 'powershell',
  tf: 'terraform',
  hcl: 'hcl',
  dockerfile: 'docker',
};

const BY_NAME: Record<string, string> = {
  dockerfile: 'docker',
  makefile: 'make',
  '.bashrc': 'shellscript',
  '.zshrc': 'shellscript',
};

/** Names people write after ``` that are not file extensions. */
const ALIASES: Record<string, string> = {
  typescript: 'tsx',
  javascript: 'tsx',
  python: 'python',
  rust: 'rust',
  ruby: 'ruby',
  csharp: 'csharp',
  kotlin: 'kotlin',
  markdown: 'markdown',
  shell: 'shellscript',
  powershell: 'powershell',
  terraform: 'terraform',
  docker: 'docker',
};

const lookUp = (table: Record<string, string>, key: string): string | null =>
  Object.hasOwn(table, key) ? table[key]! : null;

/** Grammar for a file, or null when there is none. */
export function languageOfFile(path: string): string | null {
  const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  return lookUp(BY_NAME, name) ?? lookUp(BY_EXTENSION, ext);
}

/** Grammar for the word after a ``` fence. */
export function languageOfFence(info: string): string | null {
  const word = (info.trim().split(/[\s{,]/)[0] ?? '').toLowerCase();
  return lookUp(ALIASES, word) ?? lookUp(BY_EXTENSION, word) ?? lookUp(BY_NAME, word);
}

export const ALL_LANGUAGES: readonly string[] = [
  ...new Set([...Object.values(BY_EXTENSION), ...Object.values(BY_NAME)]),
].sort();
