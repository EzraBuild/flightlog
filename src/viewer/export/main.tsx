import '../styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { LanguageRegistration } from 'shiki/core';
import type { ExportData } from '../../core/export';
import { provideGrammars } from '../code/highlight';
import { ExportApp } from './ExportApp';

const element = document.getElementById('flightreel-data');
const root = document.getElementById('root')!;
let data: ExportData | null = null;
try {
  data = JSON.parse(element?.textContent ?? '') as ExportData;
} catch {
  // Shown below.
}

if (data) {
  const { grammars } = data;
  provideGrammars((lang) =>
    Promise.resolve(
      Object.hasOwn(grammars, lang) ? (grammars[lang] as LanguageRegistration[]) : null,
    ),
  );
  createRoot(root).render(
    <StrictMode>
      <ExportApp data={data} />
    </StrictMode>,
  );
} else {
  root.textContent =
    'This Flightreel file has no session in it. It may have been cut off while it was copied.';
}
