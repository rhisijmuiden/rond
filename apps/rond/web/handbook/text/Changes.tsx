import type { ReactNode } from "react";
import type { Written } from "../../../shared/handbook/contract";
import { toText } from "../../../shared/handbook/text";

/** What is different between two versions: title, other names, kind and text. For now both of them, below each other. */
export function Changes({ before, after }: { before: Written; after: Written }): ReactNode {
  return (
    <div className="space-y-3">
      <del className="block whitespace-pre-wrap">{[before.title, before.alsoCalled, toText(before.doc)].join("\n")}</del>
      <ins className="block whitespace-pre-wrap">{[after.title, after.alsoCalled, toText(after.doc)].join("\n")}</ins>
    </div>
  );
}
