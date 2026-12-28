import { Alert, isImage, tell, useKeepPlace } from "@rond/ui";
import { Editor as Tiptap, getSchema } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Selection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Kind } from "../../../shared/handbook/contract";
import { FORMAT, readDoc, Refused, type Doc } from "../../../shared/handbook/format";
import { addressOver } from "./addresses";
import { blocks, kept } from "./blocks";
import { LinkTo } from "./LinkTo";
import { belowPicture, isPicture, looks, type Around } from "./looks";
import { cleanHtml, filesIn, ordinarySpaces } from "./paste";
import { PictureTools, type Shown } from "./Picture";
import { makeUploads, waitingIn, type Uploads } from "./pictures";
import { putPicture, selectionAt } from "./places";
import { SecretStrips, useSecret } from "./Secret";
import { partsIn } from "./templates";
import { MoreBlocks, Toolbar, type Open } from "./Toolbar";

const schema = getSchema(blocks);
/** Whether the editor knows everything in it. Otherwise it would open an empty article. */
function isKnown(doc: Doc) {
  try {
    schema.nodeFromJSON(doc).check();
    return true;
  } catch {
    return false;
  }
}

/** The text as it is kept: what the server would make of it too, so the same text is always the same. */
function read(node: Node): Doc {
  const doc = { ...kept(node.toJSON()), v: FORMAT } as Doc;
  const [last, before] = [...doc.content].reverse();
  // The empty line below a picture or a table at the end is only there to go on.
  if (before && last!.type === "paragraph" && !last.content && before.type !== "paragraph" && before.type !== "heading") doc.content.pop();
  try {
    return readDoc(doc);
  } catch (err) {
    // The server says what is wrong, with the place.
    if (err instanceof Refused) return doc;
    throw err;
  }
}

/** A picture gets its real height: the line with the cursor stays where it is on the screen. */
function keepLine(view: EditorView, change: () => void) {
  const top = () => (view.hasFocus() ? view.coordsAtPos(view.state.selection.head).top : 0);
  const before = top();
  flushSync(change); // with what React shows in its place, or the line still jumps after this
  window.scrollBy(0, top() - before);
}

interface Writing {
  editor: Tiptap;
  uploads: Uploads;
  put(files: File[]): void;
  /** Tells the page at once what is in the text now. */
  flush(): void;
}

/** Where an article is written. Only with lazy(): most people only read. */
export default function Editor({
  start,
  begins,
  kind,
  locked,
  awaited,
  head,
  end,
  onChange,
  onPicture,
  onFind,
  onMissing,
  ref,
}: {
  /** Read once. Another text: give the editor another `key`. */
  start: Doc;
  /** A new article: the cursor stands in the text already. */
  begins: boolean;
  /** Which hints it shows in empty places. */
  kind: Kind;
  /** While it is being published nobody can type. */
  locked: boolean;
  /** Somebody wants to publish or to stop, and that waits for the pictures. */
  awaited: boolean;
  /** Between the bar and the text: the title, and whether it is saved. */
  head: ReactNode;
  /** At the end of the bar: the button Publish. `warns`: something looks like a password. The button does not stand out then. */
  end(warns: boolean): ReactNode;
  /** At most every 300 ms, and at once when a picture came in. `waiting`: the names of the pictures that are not in yet. */
  onChange(doc: Doc, waiting: string[]): void;
  onPicture(file: File): Promise<{ id: string; width: number; height: number }>;
  /** Articles to link to. */
  onFind(q: string): Promise<{ id: number; title: string }[]>;
  /** "Still to be written": the number to link to. */
  onMissing(title: string): Promise<number>;
  /** `show`: the cursor goes to what was refused. The path as the server sends it, with "doc" in front. */
  ref?: Ref<{ focus(): void; show(path: readonly (string | number)[]): void }>;
}): ReactNode {
  const { t, i18n } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [opens] = useState(() => isKnown(start));
  const [writing, setWriting] = useState<Writing | null>(null);
  const [pictures, setPictures] = useState<ReadonlyMap<HTMLElement, Shown>>(new Map());
  const [open, setOpen] = useState<Open>(null);
  /** What did not come along with what was pasted. */
  const [remark, setRemark] = useState<{ text: string; count?: number } | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const secret = useSecret(writing?.editor, read);
  const [parts] = useState(() => partsIn(i18n.getFixedT("en"), i18n.getFixedT("nl")));
  const around = useRef<Around>(null!);
  around.current = { kind, t, parts, secret: secret.word, isLinking: open === "link" };
  const latest = useRef({ onChange, onPicture });
  latest.current = { onChange, onPicture };
  useKeepPlace();

  useLayoutEffect(() => {
    if (!opens) return;
    /** The text after somebody left the page: the pictures on their way still go into it. */
    let left: EditorState | null = null;
    let page = "";
    let timer = 0;
    let told = "";
    let lost = 0;
    const now = () => left ?? editor.state;
    const flush = () => {
      clearTimeout(timer);
      timer = 0;
      const doc = read(now().doc);
      const waiting = waitingIn(now().doc).map(({ key }) => uploads.get(key)?.file.name ?? "");
      const json = JSON.stringify([doc, waiting]);
      if (json === told) return;
      if (told) {
        latest.current.onChange(doc, waiting);
        timer = window.setTimeout(flush, 300);
      }
      told = json;
      if (!left) page = location.pathname + location.search;
    };
    const uploads = makeUploads((file) => latest.current.onPicture(file), now, () => {
      if (left) {
        // Nobody is there to try it again.
        const { tr } = left;
        for (const { key, at } of waitingIn(left.doc).reverse()) {
          const { file, error } = uploads.get(key)!;
          if (!error) continue;
          tr.delete(at, at + 1);
          tell({ form: `handbook.picture.${key}`, title: file.name, text: "articleText.notIn", error, to: page, link: "articleText.back" });
        }
        left = left.apply(tr);
      }
      const tr = uploads.fill(now());
      if (tr && left) left = left.apply(tr);
      else if (tr) keepLine(editor.view, () => editor.view.dispatch(tr));
      else redraw();
      flush();
    });
    const put = (files: File[]) => {
      const images = files.filter(isImage);
      setRemark(images.length < files.length ? { text: "screenshots.onlyImages" } : files.some(({ type }) => type === "image/gif") ? { text: "screenshots.gif" } : null);
      for (const file of images) editor.view.dispatch(putPicture(editor.state.tr, uploads.add(file)).scrollIntoView());
    };
    /** Below the bar, and above the keys of a phone. */
    const inSight = {
      left: 5,
      right: 5,
      get top() {
        return bar.current!.getBoundingClientRect().bottom + 12;
      },
      get bottom() {
        return 24 - window.visualViewport!.offsetTop;
      },
    };
    const editor = new Tiptap({
      element: box.current!,
      extensions: [
        ...blocks,
        looks(
          () => around.current,
          (dom, shown) =>
            setPictures((all) => {
              const next = new Map(all);
              if (shown) next.set(dom, shown);
              else next.delete(dom);
              return next;
            }),
        ),
      ],
      content: start,
      // These are in text.css: the CSP does not let a page make styles.
      injectCSS: false,
      // What somebody types or pastes stays what it was. By itself Tiptap makes "rm *.log *.tmp" into "rm .log .tmp".
      enableInputRules: ["bulletList", "orderedList", "heading", "codeBlock"],
      enablePasteRules: ["link"],
      editorProps: {
        scrollMargin: inSight,
        scrollThreshold: inSight,
        transformPastedHTML(html) {
          const clean = cleanHtml(html, { has: (key) => !!uploads.get(key), add: uploads.add });
          lost = clean.lost;
          return clean.html;
        },
        transformPasted: ordinarySpaces,
        handlePaste(view, { clipboardData }, slice): boolean {
          const address = addressOver(view.state, clipboardData?.getData("text/plain").trim() ?? "", slice);
          if (address && editor.commands.setLink({ href: address })) return editor.commands.setTextSelection(view.state.selection.to);
          const files = filesIn(clipboardData);
          if (isPicture(view.state)) view.dispatch(belowPicture(view.state));
          if (files.length) put(files);
          else setRemark(lost ? { text: "articleText.lost", count: lost } : null);
          lost = 0;
          return files.length > 0;
        },
        handleDrop(view, event, _slice, isMoved) {
          const files = isMoved ? [] : filesIn(event.dataTransfer);
          if (!files.length) return false;
          event.preventDefault();
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (at) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))));
          put(files);
          return true;
        },
      },
      onUpdate() {
        // The first letter at once: whoever closes the page right after it is asked whether they are sure.
        if (!timer) flush();
        void uploads.next();
      },
      // A picture that came in goes on its place again after "undo", and when somebody copied it before.
      onTransaction({ transaction }) {
        const tr = transaction.docChanged && uploads.fill(editor.state);
        if (tr) editor.view.dispatch(tr);
        redraw();
      },
    });
    // An empty change: only then Tiptap makes a line below a picture at the end.
    editor.view.dispatch(editor.state.tr);
    flush();
    setWriting({ editor, uploads, put, flush });

    /** What is being dragged when it comes from this page: a browser makes a file of a picture. */
    let isOurs = false;
    const drag = ({ type }: DragEvent) => void (isOurs = type === "dragstart");
    const drop = (e: DragEvent) => {
      if (e.defaultPrevented || isOurs || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault(); // without this the browser leaves the page to show the file
      if (e.type === "drop" && editor.isEditable) put([...e.dataTransfer.files]);
    };
    window.addEventListener("dragstart", drag);
    window.addEventListener("dragend", drag);
    window.addEventListener("dragover", drop);
    window.addEventListener("drop", drop);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("dragstart", drag);
      window.removeEventListener("dragend", drag);
      window.removeEventListener("dragover", drop);
      window.removeEventListener("drop", drop);
      document.removeEventListener("visibilitychange", flush);
      flush();
      left = editor.state;
      editor.destroy();
      setWriting(null);
    };
  }, []);

  const editor = writing?.editor;
  // What is not in the text itself has to be drawn again.
  useEffect(() => {
    if (editor && !editor.view.composing) editor.view.dispatch(editor.state.tr);
  }, [editor, kind, i18n.language, secret.word, open === "link"]);
  // A strip below the bar can cover the line that somebody is typing.
  useEffect(() => {
    if (editor?.view.hasFocus()) editor.view.dispatch(editor.state.tr.scrollIntoView());
  }, [editor, secret.word, open, remark]);
  useLayoutEffect(() => {
    if (!writing) return;
    writing.flush();
    writing.editor.setEditable(!locked, false);
    if (locked) setOpen(null);
  }, [writing, locked]);
  // The keys of a phone push the page up behind the edge of the screen. The bar stays below that edge.
  useEffect(() => {
    const view = window.visualViewport!;
    const follow = () => bar.current?.style.setProperty("--shift", `${view.scale < 1.01 ? view.offsetTop : 0}px`);
    view.addEventListener("scroll", follow);
    view.addEventListener("resize", follow);
    return () => {
      view.removeEventListener("scroll", follow);
      view.removeEventListener("resize", follow);
    };
  }, []);
  useEffect(() => {
    if (editor && begins) goBack();
  }, [editor]);
  useImperativeHandle(ref, () => ({
    focus: () => editor?.view.focus(),
    show(path) {
      if (!editor) return;
      editor.view.dispatch(editor.state.tr.setSelection(selectionAt(editor.state.doc, path)).scrollIntoView());
      editor.view.focus();
    },
  }));

  if (!opens) return <Alert tone="bad">{t("articleText.unknown")}</Alert>;
  /** Back to the text. Not on a phone: its keyboard would jump open. */
  const goBack = () => !matchMedia("(pointer: coarse)").matches && editor?.view.focus();
  return (
    <div onClickCapture={() => writing?.flush()} className="rounded-[inherit]">
      <div
        ref={bar}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          setOpen(null);
          editor?.view.focus();
        }}
        className="sticky top-[calc(var(--standstill,0px)+var(--shift,0px))] z-9 rounded-t-[inherit] border-b border-line bg-surface"
      >
        <div className="flex min-h-14 flex-wrap items-center justify-end gap-1 py-1.5 pr-2 pl-1.5 md:pr-4 md:pl-6 lg:pr-6 lg:pl-10">
          {editor && <Toolbar editor={editor} locked={locked} open={open} onOpen={setOpen} onFiles={writing.put} />}
          {end(!!secret.word)}
        </div>
        {editor && (
          <>
            {open === "more" && <MoreBlocks editor={editor} onClose={() => setOpen(null)} />}
            {open === "link" && (
              <LinkTo
                editor={editor}
                onFind={onFind}
                onMissing={onMissing}
                onClose={() => {
                  setOpen(null);
                  goBack();
                }}
              />
            )}
            <fieldset disabled={locked} className="min-w-0">
              <SecretStrips secret={secret} onDone={goBack} />
            </fieldset>
          </>
        )}
        {remark && (
          <Alert tone="warn" onClose={() => setRemark(null)} className="mx-2 mb-2 sm:mx-4">
            {t(remark.text, { count: remark.count })}
          </Alert>
        )}
      </div>
      <div className="px-4 pb-8 md:px-8 lg:px-12">
        {head}
        <div ref={box} />
      </div>
      {writing &&
        [...pictures.values()].map((shown, i) =>
          createPortal(
            <PictureTools editor={writing.editor} shown={shown} locked={locked} awaited={awaited} upload={shown.waiting ? writing.uploads.get(shown.waiting) : undefined} onRetry={() => (writing.uploads.retry(shown.waiting!), redraw())} />,
            shown.dom,
            String(i),
          ),
        )}
    </div>
  );
}
