"use client";

// The first steps of a workspace in which nothing is yet, each with its state (lib/data/first-steps.ts). They go away by themselves.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, CodeBlock, SectionHeader, Status } from "@dodd/ui";
import { AddProject } from "@/components/projects/AddProject";
import type { FirstSteps as Steps } from "@/lib/data/first-steps";

function Step({ title, done, children }: { title: string; done: boolean; children?: ReactNode }) {
  return (
    <li data-done={done || undefined}>
      <h3>{title}</h3>
      <Status kind={done ? "done" : "todo"} />
      {done ? null : <div data-part="how">{children}</div>}
    </li>
  );
}

/** `onChanged`: a project was added, so the page is to be read again. */
export function FirstSteps({ steps: { agent, project, workspace }, onChanged }: { steps: Steps; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  // The dialog gives the focus back to its button, which goes away once the project is there.
  const section = useRef<HTMLElement>(null), added = useRef(false);
  useEffect(() => {
    if (!added.current || project === null) return;
    added.current = false;
    if (document.activeElement === document.body) section.current?.focus();
  }, [project]);
  return (
    <section ref={section} className="dodd-focus" tabIndex={-1} data-part="start" aria-label="First steps">
      <SectionHeader title="First steps" level={2} />
      <ol role="list">
        <Step title="Connect an agent" done={agent.connected === true}>
          {agent.command === null ? (
            <p>Dodd's MCP server is switched off. To switch it on, remove DODD_MCP_HTTP=0 from the environment that Dodd starts in, then stop Dodd and start it again.</p>
          ) : (
            <>
              <p>{agent.connected === null ? "Whether an agent is connected can't be read. To connect one, run this in a terminal:" : "Run this in a terminal:"}</p>
              <CodeBlock name="Command" code={agent.command} />
              <p>For another agent, change the name in it: claude-code, codex or antigravity.</p>
            </>
          )}
        </Step>
        <Step title="Add a project" done={project !== null}>
          <p>Give it a name and the folder where its files are.</p>
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add project</Button>
        </Step>
        <Step title="Let your agent make the first task" done={false}>
          <p>Open the agent in {workspace} and type:</p>
          <CodeBlock name="Sentence" code={project === null ? "Add my project at <folder> to Dodd and make a task for what I want to do next." : `Make a task in Dodd for what I want to do next in ${project}.`} />
        </Step>
      </ol>
      {adding ? <AddProject takenKeys={[]} onClose={() => setAdding(false)} onCreated={() => { added.current = true; setAdding(false); onChanged(); }} /> : null}
    </section>
  );
}
