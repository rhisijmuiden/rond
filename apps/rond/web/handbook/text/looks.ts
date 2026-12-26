import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView, type NodeViewConstructor } from "@tiptap/pm/view";
import type { Kind } from "../../../shared/handbook/contract";
import { pictureUrl } from "./ArticleText";
import type { Shown } from "./Picture";
import { cursorAt, namesIn, nextStep, pictureBeside, placeOf } from "./places";
import { hintsIn } from "./templates";

/** What the page knows and the text does not. */
export interface Around {
  kind: Kind;
  t(key: string): string;
  /** The headings of the templates: see partsIn(). */
  parts: ReadonlyMap<string, string>;
  /** A word that looks like a password. */
  secret: string | null;
  /** Somebody looks for an address: the words that it is for stay marked. */
  isLinking: boolean;
}

export const isPicture = ({ selection }: EditorState) => selection instanceof NodeSelection && selection.node.type.name === "image";
/** Below the picture that is selected: what somebody types or pastes never takes its place. */
export const belowPicture = ({ tr, selection }: EditorState) => cursorAt(tr, selection.to);

/** What is not in the text itself: hints, the word above a box, the name of a step, and what looks like a password. */
function decorations({ doc, selection }: EditorState, { kind, t, parts, secret, isLinking }: Around) {
  const all = hintsIn(doc, kind, parts).map(({ at, size, hint }) => Decoration.node(at, at + size, { "data-hint": t(`articleText.hints.${hint}`) }));
  doc.forEach((block, at) => {
    if (block.type.name !== "callout") return;
    const label = t(`articleText.${block.attrs.kind}`);
    all.push(Decoration.node(at, at + block.nodeSize, { "data-label": label, "aria-label": label }));
  });
  for (const { from, to } of namesIn(doc)) all.push(Decoration.inline(from, to, { class: "name" }));
  const word = secret && placeOf(doc, secret);
  if (word) all.push(Decoration.inline(word.from, word.to, { class: "secret" }));
  if (isLinking) all.push(Decoration.inline(selection.from, selection.to, { class: "linking" }));
  return DecorationSet.create(doc, all);
}

function handleKeyDown(view: EditorView, { key, shiftKey, ctrlKey, metaKey, altKey }: KeyboardEvent) {
  const { state } = view;
  const go = (tr: Transaction | null) => {
    if (tr) view.dispatch(tr.scrollIntoView());
    return !!tr;
  };
  if (shiftKey || ctrlKey || metaKey || altKey) return false;
  if (key === "Backspace") return go(pictureBeside(state, -1));
  if (key === "Delete") return go(pictureBeside(state, 1));
  if (key === "Enter") return go(isPicture(state) ? belowPicture(state) : nextStep(state));
  if (key !== "Tab" || !isPicture(state)) return false;
  const field = (view.nodeDOM(state.selection.from) as HTMLElement).querySelector("input");
  field?.focus();
  return !!field;
}

/** A phone makes other quotes and dashes of what somebody types. A command does not work with those. */
const plainSigns = (text: string) => text.replace(/[\u201c-\u201f]/g, '"').replace(/[\u2018-\u201b]/g, "'").replace(/\u2014/g, "--").replace(/\u2013/g, "-");

function handleTextInput(view: EditorView, from: number, to: number, text: string) {
  const { state } = view;
  const isCommand = !!state.selection.$from.parent.type.spec.code;
  if (!isPicture(state) && (!isCommand || plainSigns(text) === text)) return false;
  view.dispatch((isPicture(state) ? belowPicture(state).insertText(text) : state.tr.insertText(plainSigns(text), from, to)).scrollIntoView());
  return true;
}

/** Typing over words that are selected. A browser gives the new letter the look of those words as an inline style, and those are not allowed here. */
function handleKeyPress(view: EditorView, { key }: KeyboardEvent) {
  const { empty, from, to } = view.state.selection;
  if (empty || key.length > 1) return false;
  const type = () => view.state.tr.insertText(key).scrollIntoView();
  if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, key, type))) view.dispatch(type());
  return true;
}

/** How the text looks while somebody writes, and what the keys do that Tiptap does not do by itself. `onShown` hears where the pictures are, for what React shows with them. */
export const looks = (around: () => Around, onShown: (dom: HTMLElement, shown: Shown | null) => void) => {
  const picture: NodeViewConstructor = (first, _view, getPos) => {
    const dom = document.createElement("div");
    const frame = document.createElement("div");
    const img = document.createElement("img");
    frame.className = "picture";
    frame.append(img);
    let { attrs } = first;
    const draw = (selected: boolean) => {
      const { id, alt, width, height, waiting } = attrs;
      // Its size is there before the picture itself: the text below it does not jump.
      dom.className = selected ? "shot ProseMirror-selectednode" : "shot";
      if (id && !frame.isConnected) {
        img.src = pictureUrl(id);
        dom.prepend(frame);
      }
      frame.style.setProperty("--ratio", String(width / height));
      Object.assign(img, { alt, width, height, draggable: false });
      onShown(dom, { dom, at: () => getPos()!, alt, waiting, selected });
    };
    let isSelected = false;
    draw(false);
    return {
      dom,
      update(next) {
        if (next.type !== first.type || (attrs.id && next.attrs.id !== attrs.id)) return false;
        attrs = next.attrs;
        draw(isSelected);
        return true;
      },
      selectNode: () => draw((isSelected = true)),
      deselectNode: () => draw((isSelected = false)),
      // What happens in the field for the description is not for the text.
      stopEvent: ({ target }) => (target as Element).closest("[data-tools]") !== null,
      ignoreMutation: () => true,
      destroy: () => onShown(dom, null),
    };
  };
  return Extension.create({
    name: "rond",
    // Before the lists of Tiptap: "Enter" in a step with a picture is ours.
    priority: 1000,
    addProseMirrorPlugins: () => [
      new Plugin({
        props: {
          attributes() {
            const { kind, t } = around();
            return { class: kind === "howto" ? "article howto" : "article", role: "textbox", "aria-multiline": "true", "aria-label": t("articleText.label"), spellcheck: "true" };
          },
          decorations: (state) => decorations(state, around()),
          nodeViews: { image: picture },
          handleKeyDown,
          handleTextInput,
          handleKeyPress,
          handleDOMEvents: {
            compositionstart: (view) => void (isPicture(view.state) && view.dispatch(belowPicture(view.state))),
          },
        },
      }),
    ],
  });
};
