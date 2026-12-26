import { useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import type { Kind } from "../../../shared/handbook/contract";
import type { Doc } from "../../../shared/handbook/format";
import { toText } from "../../../shared/handbook/text";

/** Where an article is written. Only with lazy(): most people only read. For now a box to type in: every line is a paragraph. */
export default function Editor({
  start,
  locked,
  head,
  end,
  onChange,
  ref,
}: {
  /** Read once. Another text: give the editor another `key`. */
  start: Doc;
  /** Which hints it shows in empty places. */
  kind: Kind;
  /** While it is being published nobody can type. */
  locked: boolean;
  /** Between the bar and the text: the title, and whether it is saved. */
  head: ReactNode;
  /** At the end of the bar: the button Publish. `warns`: something looks like a password. The button does not stand out then. */
  end(warns: boolean): ReactNode;
  /** At most every 300 ms, and at once when a picture came in. `waiting`: how many pictures are not in yet. */
  onChange(doc: Doc, waiting: number): void;
  onPicture(file: File): Promise<{ id: string; width: number; height: number }>;
  /** Articles to link to. */
  onFind(q: string): Promise<{ id: number; title: string }[]>;
  /** "Still to be written": the number to link to. */
  onMissing(title: string): Promise<number>;
  /** `show`: the cursor goes to what was refused. The path as the server sends it, with "doc" in front. */
  ref?: Ref<{ focus(): void; show(path: readonly (string | number)[]): void }>;
}): ReactNode {
  const { t } = useTranslation();
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => box.current?.focus(), show: () => box.current?.focus() }));
  const read = (text: string): Doc => ({ type: "doc", v: 1, content: text.split("\n").map((line) => ({ type: "paragraph", ...(line && { content: [{ type: "text", text: line }] }) })) });
  return (
    <>
      <div className="flex justify-end">{end(false)}</div>
      {head}
      <textarea ref={box} aria-label={t("articleText.label")} rows={12} className="w-full" defaultValue={toText(start)} readOnly={locked} onChange={(e) => onChange(read(e.target.value), 0)} />
    </>
  );
}
