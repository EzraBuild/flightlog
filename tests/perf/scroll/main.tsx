import { createRoot } from 'react-dom/client';
import { ClaudeParser } from '../../../src/core/parse/claude';
import '../../../src/viewer/code/grammars';
import { SessionView } from '../../../src/viewer/session/SessionView';
import '../../../src/viewer/styles/base.css';
import { syntheticRecords } from '../../support/records';

/** The real parser and the real session page, with 10,000 generated steps. */
const parser = new ClaudeParser({ file: 'synthetic.jsonl' });
syntheticRecords(1, 10_000).forEach((r, i) => parser.push(JSON.stringify(r), i + 1));
const session = parser.finish();
document.title = `${session.steps.length} steps`;
createRoot(document.getElementById('root')!).render(
  <SessionView
    detail={{ key: 'scroll', session, agents: {}, home: '/home/dev' }}
    source={{ subagent: () => Promise.resolve([]) }}
    hrefOf={(step) => `#${step}`}
    step={null}
  />,
);
