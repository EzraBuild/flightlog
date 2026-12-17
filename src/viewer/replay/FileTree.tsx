import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { buildTree, filesAt, type FileState, type Touch, type TreeNode } from '../../core/files';
import { formatCompact, formatCount, tildePath } from '../../core/format';
import { ExpandIcon } from '../ui/icons';
import './files.css';

interface FileTreeProps {
  touches: readonly Touch[][];
  cwd: string | null;
  home: string;
  /** The last step on screen, or null when all steps show. */
  index: number | null;
  /** The file whose steps are shown alone. */
  selected: string | null;
  onSelect: (path: string | null) => void;
}

/** Every file the session touched. During a replay, files light up as they are touched. */
export function FileTree({ touches, cwd, home, index, selected, onSelect }: FileTreeProps) {
  const all = useMemo(() => filesAt(touches, touches.length - 1), [touches]);
  const now = useMemo(
    () => (index === null ? all : filesAt(touches, index)),
    [touches, index, all],
  );
  const tree = useMemo(
    () => buildTree([...all.keys()], cwd, (p) => tildePath(p, home)),
    [all, cwd, home],
  );
  const changed = useMemo(() => [...now.values()].filter((f) => f.changes > 0), [now]);
  const list = useRef<HTMLUListElement>(null);
  // Only narrow windows have the button for this. Wide ones always show the files.
  const [open, setOpen] = useState(false);

  // Keep the file that was just touched in view, without moving the page itself.
  useEffect(() => {
    if (index === null) return;
    const box = list.current;
    const lit = box?.querySelector<HTMLElement>('[data-lit]');
    if (!box || !lit) return;
    const top = lit.offsetTop - box.offsetTop;
    if (top < box.scrollTop + 24) box.scrollTop = top - 24;
    else if (top > box.scrollTop + box.clientHeight - 52) {
      box.scrollTop = top - box.clientHeight + 52;
    }
  }, [index]);

  return (
    <nav className="files" aria-labelledby="files" data-open={open || undefined}>
      <div className="files-inner">
        <h2 id="files" className="label">
          <span id="files-name">Files</span>
          <button
            type="button"
            className="files-toggle"
            aria-expanded={open}
            aria-labelledby="files-name"
            onClick={() => setOpen(!open)}
          >
            <ExpandIcon open={open} />
          </button>
          <span className="files-sum">
            {changed.length > 0
              ? `${formatCount(changed.length)} changed`
              : all.size > 0
                ? 'None changed'
                : ''}
          </span>
        </h2>
        {all.size === 0 ? (
          <p className="files-empty">
            This session did not read or change any file that the log names.
          </p>
        ) : (
          <ul ref={list}>
            <Nodes
              nodes={tree}
              depth={0}
              now={now}
              index={index}
              selected={selected}
              onSelect={onSelect}
            />
          </ul>
        )}
      </div>
    </nav>
  );
}

interface NodesProps {
  nodes: TreeNode[];
  depth: number;
  now: Map<string, FileState>;
  index: number | null;
  selected: string | null;
  onSelect: (path: string | null) => void;
}

function Nodes({ nodes, depth, now, index, selected, onSelect }: NodesProps) {
  return nodes.map((n) =>
    n.path === null ? (
      <li key={`/${n.name}`}>
        <span className="folder" style={{ '--depth': depth } as CSSProperties}>
          {n.name}
        </span>
        <ul>
          <Nodes
            nodes={n.children}
            depth={depth + 1}
            now={now}
            index={index}
            selected={selected}
            onSelect={onSelect}
          />
        </ul>
      </li>
    ) : (
      <File
        key={n.path}
        name={n.name}
        path={n.path}
        depth={depth}
        state={now.get(n.path)}
        lit={index !== null && now.get(n.path)?.last === index}
        selected={selected === n.path}
        onSelect={onSelect}
      />
    ),
  );
}

interface FileProps {
  name: string;
  path: string;
  depth: number;
  state: FileState | undefined;
  lit: boolean;
  selected: boolean;
  onSelect: (path: string | null) => void;
}

const File = memo(
  function File({ name, path, depth, state, lit, selected, onSelect }: FileProps) {
    const changed = state !== undefined && state.changes > 0;
    return (
      <li>
        <button
          type="button"
          className="file"
          data-state={state === undefined ? 'later' : changed ? 'changed' : 'read'}
          data-lit={lit || undefined}
          aria-pressed={selected}
          title={path}
          style={{ '--depth': depth } as CSSProperties}
          onClick={() => onSelect(selected ? null : path)}
        >
          {/* A new key starts the glow again when the same file is touched twice. */}
          {lit && <span key={state!.changes + state!.reads} className="glow" />}
          <span className="file-name">{name}</span>
          {changed && (
            <span className="num file-counts">
              <span className="good">+{formatCompact(state.added)}</span>{' '}
              <span className="bad">−{formatCompact(state.removed)}</span>
            </span>
          )}
        </button>
      </li>
    );
  },
  // `state` is a new object for every step: compare what is shown.
  (a, b) =>
    a.lit === b.lit &&
    a.selected === b.selected &&
    a.path === b.path &&
    a.name === b.name &&
    a.depth === b.depth &&
    a.onSelect === b.onSelect &&
    a.state?.changes === b.state?.changes &&
    a.state?.reads === b.state?.reads &&
    a.state?.added === b.state?.added &&
    a.state?.removed === b.state?.removed,
);
