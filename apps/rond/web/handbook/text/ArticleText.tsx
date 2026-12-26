import type { ReactNode } from "react";
import type { Doc } from "../../../shared/handbook/format";
import { headingsOf, stepsOf, toText } from "../../../shared/handbook/text";

/** Shows an article. For now only the words of it. */
export function ArticleText({
  doc,
  steps,
}: {
  doc: Doc;
  /** Only on the page of a how-to. Without it a step has a number, and no button. */
  steps?: { done: ReadonlySet<number>; onToggle(step: number): void };
}): ReactNode {
  const headings = headingsOf(doc);
  const names = stepsOf(doc);
  return (
    <div className="space-y-3">
      {headings.map(({ id, text }) => (
        <h2 key={id} id={id} className="font-semibold">
          {text}
        </h2>
      ))}
      {names.map((name, i) => (
        <p key={i} id={`step-${i + 1}`}>
          {steps && <input type="checkbox" aria-label={name} checked={steps.done.has(i + 1)} onChange={() => steps.onToggle(i + 1)} />} {i + 1}. {name}
        </p>
      ))}
      <p className="whitespace-pre-wrap">{toText(doc)}</p>
    </div>
  );
}
