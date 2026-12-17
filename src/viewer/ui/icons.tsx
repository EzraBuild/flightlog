import type { ReactNode } from 'react';

/** Small line icons. Always decorative: the control or text next to them has the name. */
function Icon({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="square"
    >
      {children}
    </svg>
  );
}

export const SearchIcon = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3.5 3.5" />
  </Icon>
);
export const SunIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="2.75" />
    <path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M13 3l-1 1M4 12l-1 1" />
  </Icon>
);
export const MoonIcon = () => (
  <Icon>
    <path d="M13.5 9.5A6 6 0 0 1 6.5 2.5a6 6 0 1 0 7 7Z" strokeLinejoin="round" />
  </Icon>
);
export const AlertIcon = () => (
  <Icon size={14}>
    <path d="M8 2 1.5 13.5h13L8 2Z" strokeLinejoin="round" />
    <path d="M8 6.5v3M8 11.5v.1" />
  </Icon>
);
export const CloseIcon = () => (
  <Icon size={14}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Icon>
);
export const ExpandIcon = ({ open }: { open: boolean }) => (
  <Icon size={12}>
    <path d={open ? 'M2.5 8h11' : 'M2.5 8h11M8 2.5v11'} />
  </Icon>
);
export const PlayIcon = () => (
  <Icon>
    <path d="M4.5 2.5v11l9-5.5-9-5.5Z" fill="currentColor" />
  </Icon>
);
export const PauseIcon = () => (
  <Icon>
    <path d="M5 3v10M11 3v10" strokeWidth="2.5" />
  </Icon>
);
export const BackwardIcon = () => (
  <Icon>
    <path d="m10 4-4 4 4 4" />
  </Icon>
);
export const ForwardIcon = () => (
  <Icon>
    <path d="m6 4 4 4-4 4" />
  </Icon>
);
export const BackIcon = () => (
  <Icon size={14}>
    <path d="M13.5 8h-11M6.5 4l-4 4 4 4" />
  </Icon>
);
export const SortIcon = ({ desc }: { desc: boolean }) => (
  <Icon size={10}>
    <path strokeWidth="2" d={desc ? 'm3 5.5 5 5 5-5' : 'm3 10.5 5-5 5 5'} />
  </Icon>
);

/** The mark: steps of a session with the playhead across them. */
export const Logo = () => (
  <svg aria-hidden="true" className="logo" width="22" height="22" viewBox="0 0 24 24" fill="none">
    <rect x="0.5" y="0.5" width="23" height="23" stroke="var(--line-strong)" />
    <path d="M5 7h9M5 12h14M5 17h7" stroke="currentColor" strokeWidth="2" />
    <path d="M16 4v16" stroke="var(--accent)" strokeWidth="2" />
  </svg>
);
