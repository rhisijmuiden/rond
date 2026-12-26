import { buttonClass, cx } from "@rond/ui";
import { findParentNode, type ChainedCommands, type Editor } from "@tiptap/core";
import { setBlockType } from "@tiptap/pm/commands";
import type { EditorState } from "@tiptap/pm/state";
import { Bold, Ellipsis, Heading, Image, Link, List, ListOrdered, type LucideIcon } from "lucide-react";
import { useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LIMITS } from "../../../shared/handbook/format";
import { isPicture } from "./looks";
import { putTable, toggleBox, toggleCommand, withoutLastLine } from "./places";

/** What can be open below the bar. */
export type Open = "link" | "more" | null;

const TONES = { plain: "bg-surface-2", warn: "bg-warn-soft", ok: "bg-ok-soft" };
/** A strip below the buttons. */
export const Strip = ({ tone = "plain", className, ...rest }: HTMLAttributes<HTMLDivElement> & { tone?: keyof typeof TONES }) => (
  <div {...rest} className={cx("mx-2 mb-2 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-md px-4 py-3 sm:mx-4 forced-colors:border", TONES[tone], className)} />
);

const listOf = ({ selection }: EditorState) => findParentNode((node) => node.type.name.endsWith("List"))(selection)?.node.type.name;
/** What a button does with the text, with the cursor back in it. */
const changer = (editor: Editor) => (how: (chain: ChainedCommands) => ChainedCommands) => () => {
  editor.view.dispatch(withoutLastLine(editor.state));
  how(editor.chain().focus()).run();
};

/** The text keeps its selection, and a phone its keyboard: a press on a button does not take the focus out of it. */
const keepFocus = { onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() };

/** One stop for Tab, and the arrows within it: the pattern for a toolbar. */
export function Toolbar({ editor, locked, open, onOpen, onFiles }: { editor: Editor; locked: boolean; open: Open; onOpen(open: Open): void; onFiles(files: File[]): void }) {
  const { t } = useTranslation();
  const bar = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [at, setAt] = useState(0);
  const { state } = editor;
  const list = listOf(state);
  const isHeading = editor.isActive("heading");
  // A command and a picture cannot be bold, a list or a link.
  const isText = !editor.isActive("codeBlock") && !isPicture(state);
  const button = (name: string, Icon: LucideIcon, act: () => void, isOn?: boolean, isOff = false) => ({ name, Icon, act, isOn, isOff: isOff || locked });
  const change = changer(editor);
  const toggle = (which: Open) => () => onOpen(open === which ? null : which);
  const buttons = [
    button("heading", Heading, change((chain) => chain.toggleHeading({ level: 2 })), isHeading, !isHeading && !setBlockType(state.schema.nodes.heading!)(state)),
    button("bold", Bold, change((chain) => chain.toggleBold()), editor.isActive("bold"), !isText),
    button("bullets", List, change((chain) => chain.toggleBulletList()), list === "bulletList", !isText),
    button("steps", ListOrdered, change((chain) => chain.toggleOrderedList()), list === "orderedList", !isText),
    button("addPicture", Image, () => files.current!.click()),
    button("link", Link, toggle("link"), editor.isActive("link"), !isText),
    button("more", Ellipsis, toggle("more")),
  ];
  const go = (to: number) => bar.current!.querySelectorAll("button")[(to + buttons.length) % buttons.length]!.focus();
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    go(to);
  };
  return (
    <div ref={bar} role="toolbar" aria-label={t("articleText.bar.label")} onKeyDown={onKeyDown} className="flex min-w-0 flex-1 md:flex-none">
      {buttons.map(({ name, Icon, act, isOn, isOff }, i) => {
        const isOpen = name === "link" || name === "more" ? open === name : undefined;
        return (
          <button
            key={name}
            type="button"
            title={t(`articleText.bar.${name}`)}
            aria-label={t(`articleText.bar.${name}`)}
            aria-pressed={isOn}
            aria-expanded={isOpen}
            aria-disabled={isOff || undefined}
            tabIndex={i === at ? 0 : -1}
            onFocus={() => setAt(i)}
            {...keepFocus}
            onClick={() => !isOff && act()}
            className={cx("grid h-11 min-w-7 max-w-11 flex-1 place-items-center rounded-md transition-colors md:w-11 md:flex-none", isOff ? "cursor-default opacity-40" : "hover:bg-surface-2", (isOn || isOpen) && "bg-surface-2 text-link")}
          >
            <Icon className="size-5" strokeWidth={isOn ? 2.6 : 2} aria-hidden />
          </button>
        );
      })}
      <input
        ref={files}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          onFiles([...e.target.files!]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** "More": the blocks that need a word instead of an icon, and in a table what can be done with that. */
export function MoreBlocks({ editor, onClose }: { editor: Editor; onClose(): void }) {
  const { t } = useTranslation();
  const { state, view } = editor;
  const table = findParentNode(({ type }) => type.name === "table")(state.selection)?.node;
  const box = state.selection.$from.depth ? state.selection.$from.node(1).attrs.kind : undefined;
  const isCommand = editor.isActive("codeBlock");
  const change = changer(editor);
  const put = (how: typeof toggleCommand) => () => {
    view.dispatch(withoutLastLine(editor.state));
    view.dispatch(how(editor.state).scrollIntoView());
    view.focus();
  };
  const blocks: [string, () => void, boolean?][] = [
    ["careful", put((now) => toggleBox(now, "careful")), box === "careful"],
    ["need", put((now) => toggleBox(now, "need")), box === "need"],
    ["bar.ticks", change((chain) => chain.toggleTaskList()), listOf(state) === "taskList"],
    ["bar.command", put(toggleCommand), isCommand],
  ];
  // Several rows after each other: these leave the strip open.
  const cells: [string, () => void, boolean?][] = !table
    ? []
    : [
        ...(table.childCount < LIMITS.rows ? [["bar.addRow", change((chain) => chain.addRowAfter())] as [string, () => void]] : []),
        ...(table.firstChild!.childCount < LIMITS.columns ? [["bar.addColumn", change((chain) => chain.addColumnAfter())] as [string, () => void]] : []),
        ["bar.deleteRow", change((chain) => chain.deleteRow())],
        ["bar.deleteColumn", change((chain) => chain.deleteColumn())],
        ["bar.deleteTable", change((chain) => chain.deleteTable())],
      ];
  const show = ([name, act, isOn]: [string, () => void, boolean?], stays: boolean): ReactNode => (
    <button
      key={name}
      type="button"
      aria-pressed={isOn}
      {...keepFocus}
      onClick={() => {
        act();
        if (!stays) onClose();
      }}
      className={cx(buttonClass("secondary", "sm"), "pointer-coarse:min-h-11", isOn && "border-brand-light text-link")}
    >
      {t(`articleText.${name}`)}
    </button>
  );
  if (!table) blocks.splice(2, 0, ["bar.table", put(putTable)]);
  return (
    <Strip role="group" aria-label={t("articleText.bar.more")} className="gap-2 sm:gap-x-3">
      {cells.map((cell) => show(cell, cell[0] !== "bar.deleteTable"))}
      {blocks.map((block) => show(block, false))}
    </Strip>
  );
}
