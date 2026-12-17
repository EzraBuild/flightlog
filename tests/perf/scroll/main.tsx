import { createRoot } from 'react-dom/client';
import { ClaudeParser } from '../../../src/core/parse/claude';
import { StepList } from '../../../src/viewer/timeline/StepList';
import { syntheticRecords } from '../../support/records';

/** The real parser and the real list, with 10,000 generated steps. */
const parser = new ClaudeParser({ file: 'synthetic.jsonl' });
syntheticRecords(1, 10_000).forEach((r, i) => parser.push(JSON.stringify(r), i + 1));
const { steps } = parser.finish();
document.title = `${steps.length} steps`;
createRoot(document.getElementById('root')!).render(<StepList steps={steps} />);
