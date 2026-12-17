import type { ReactNode } from 'react';
import { AlertIcon } from './icons';

/** A message about something that went wrong, with what to do about it. */
export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="notice" role="alert">
      <AlertIcon />
      <p>
        <strong>{title}</strong> {children}
      </p>
    </div>
  );
}
