// The examples page: every example with its name, then the plain HTML forms. Bundled by scripts/examples-page.mjs.
// With `?sections=button,menu` in the address it draws only these components, their plain forms included. The browser tests use
// that: the whole page costs each of them more with every new component.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { actionExamples } from './actions.tsx';
import { boardExamples } from './boards.tsx';
import { chartExamples } from './charts.tsx';
import { dateExamples } from './dates.tsx';
import { fieldExamples } from './fields.tsx';
import { pathExamples } from './paths.tsx';
import { feedbackExamples } from './feedback.tsx';
import { readingExamples } from './reading.tsx';
import { compareExamples } from './compare.tsx';
import { transcriptExamples } from './transcript.tsx';
import { cases } from './cases.tsx';
import { inputExamples } from './inputs.tsx';
import { listExamples } from './lists.tsx';
import { numberExamples } from './numbers.tsx';
import { panelExamples } from './panels.tsx';
import { decisionExamples } from './decisions.tsx';
import { rowExamples } from './rows.tsx';
import { scheduleExamples } from './schedules.tsx';
import { selectExamples } from './selects.tsx';
import { sheetExamples } from './sheets.tsx';
import { statusExamples } from './status.tsx';

const examples = [
  ...actionExamples,
  ...statusExamples,
  ...numberExamples,
  ...chartExamples,
  ...inputExamples,
  ...selectExamples,
  ...sheetExamples,
  ...dateExamples,
  ...pathExamples,
  ...fieldExamples,
  ...scheduleExamples,
  ...rowExamples,
  ...listExamples,
  ...boardExamples,
  ...feedbackExamples,
  ...panelExamples,
  ...decisionExamples,
  ...readingExamples,
  ...compareExamples,
  ...transcriptExamples,
];

const id = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function Cases() {
  return <main>{Object.entries(cases).map(([name, node]) => <div key={name} className="ex ex-wide" data-case={name}><div className="ex-node">{node}</div></div>)}</main>;
}

function Page() {
  const wanted = new URLSearchParams(location.search).get('sections')?.split(',');
  const shown = wanted ? examples.filter((e) => wanted.includes(id(e.component))) : examples;
  // Said on the page, so that a test with a wrong name fails at once.
  const missing = wanted?.filter((name) => !examples.some((e) => id(e.component) === name)).map((name) => `"${name}"`).join(', ');
  const components = [...new Set(shown.map((e) => e.component))];
  return (
    <main data-missing={missing || undefined}>
      <h1>@dodd/ui components</h1>
      {components.map((component) => (
        <section key={component} data-component={id(component)}>
          <h2>{component}</h2>
          <div className="ex-list">
            {shown.filter((e) => e.component === component).map((e) => (
              <div key={e.name} className={`ex ${e.frame ?? ''}`} data-example={id(e.name)}>
                <span className="ex-name">{e.name}</span>
                <div className="ex-node">{e.node}</div>
              </div>
            ))}
          </div>
        </section>
      ))}
      <section data-component="plain">
        <h2>Plain HTML, without a script</h2>
        <div className="ex-list">
          {shown.filter((e) => e.html).map((e) => (
            <div key={`${e.component} ${e.name}`} className={`ex ${e.frame ?? ''}`} data-example={id(`${e.component} ${e.name}`)}>
              <span className="ex-name">{`${e.component} · ${e.name}`}</span>
              <div className="ex-node" dangerouslySetInnerHTML={{ __html: e.html! }} />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode>{location.hash === '#cases' ? <Cases /> : <Page />}</StrictMode>);
