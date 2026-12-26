import { Button, IconButton } from "@rond/ui";
import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Doc } from "../../../shared/handbook/format";
import { hrefsOf, toText } from "../../../shared/handbook/text";
import { placeOf } from "./places";
import { looksSecret } from "./secret";
import { Strip } from "./Toolbar";

/** What somebody said is no password. Until the page is loaded again. */
const fine = new Set<string>();

/** A word that was taken out: its place, which moves along with the text, and how it comes back. */
interface Taken {
  word: string;
  from: number;
  to: number;
  back(tr: Transaction, from: number, to: number): Transaction;
}

/** Looks for passwords in the text, also in the address behind a link. One at a time. */
export function useSecret(editor: Editor | undefined, read: (node: Node) => Doc) {
  const [word, setWord] = useState<string | null>(null);
  const [taken, setTaken] = useState<Taken | null>(null);
  const look = useRef(() => {});
  useEffect(() => {
    if (!editor) return;
    let timer = 0;
    look.current = () => {
      clearTimeout(timer);
      const { doc } = editor.state;
      const text = read(doc);
      const found = [toText(text), ...hrefsOf(text)].flatMap(looksSecret).find((one) => !fine.has(one) && placeOf(doc, one));
      setWord(found ?? null);
    };
    const onTransaction = ({ transaction: { docChanged, mapping, doc } }: { transaction: Transaction }) => {
      if (!docChanged) return;
      clearTimeout(timer);
      timer = window.setTimeout(look.current, 800);
      setTaken((now) => {
        if (!now || placeOf(doc, now.word)) return null;
        const from = mapping.map(now.from);
        return { ...now, from, to: Math.max(from, mapping.map(now.to, -1)) };
      });
    };
    look.current();
    editor.on("transaction", onTransaction);
    return () => {
      clearTimeout(timer);
      editor.off("transaction", onTransaction);
    };
  }, [editor]);

  return {
    word,
    taken,
    close: () => setTaken(null),
    isFine() {
      fine.add(word!);
      look.current();
    },
    takeOut() {
      const { state, view } = editor!;
      const place = placeOf(state.doc, word!);
      if (!place) return look.current();
      const { from, to } = place;
      const { tr, schema, doc } = state;
      if (doc.textBetween(from, to, undefined, "\n") === word) {
        const slice = doc.slice(from, to);
        tr.replaceWith(from, to, schema.text("…"));
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)).setStoredMarks([]).scrollIntoView());
        setTaken({ word: word!, from, to: from + 1, back: (now, a, b) => now.replace(a, b, slice) });
      } else {
        // It is in the address behind these words. The words can stay.
        const link = doc.nodeAt(from)!.marks.find(({ type }) => type.name === "link")!;
        view.dispatch(tr.removeMark(from, to, link).setSelection(TextSelection.create(tr.doc, to)).scrollIntoView());
        setTaken({ word: word!, from, to, back: (now, a, b) => now.addMark(a, b, link) });
      }
      look.current();
    },
    putBack() {
      editor!.view.dispatch(taken!.back(editor!.state.tr, taken!.from, taken!.to).scrollIntoView());
    },
  };
}

export function SecretStrips({ secret: { word, taken, close, isFine, takeOut, putBack }, onDone }: { secret: ReturnType<typeof useSecret>; /** Back to the text. */ onDone(): void }) {
  const { t } = useTranslation();
  const and = (act: () => void) => () => {
    act();
    onDone();
  };
  return (
    <>
      {word && (
        <Strip tone="warn" role="alert" className="gap-x-5 gap-y-3">
          <p className="min-w-0 flex-[1_1_16rem]">
            <strong className="font-mono [overflow-wrap:anywhere]">{word}</strong> <strong>{t("articleText.secret.looks")}</strong> {t("articleText.secret.article")}
          </p>
          <div className="flex flex-wrap gap-2.5">
            <Button onClick={and(takeOut)}>{t("articleText.secret.takeOut")}</Button>
            <Button variant="secondary" onClick={and(isFine)}>
              {t("articleText.secret.fine")}
            </Button>
          </div>
        </Strip>
      )}
      {taken && (
        <Strip tone="ok" role="status" className="gap-x-5 pr-1">
          <p className="min-w-0 flex-[1_1_16rem]">{t("articleText.secret.out")}</p>
          <div className="flex items-center gap-1">
            <button type="button" onClick={and(putBack)} className="min-h-11 font-semibold text-link underline underline-offset-3">
              {t("articleText.secret.putBack")}
            </button>
            <IconButton label={t("common.close")} onClick={and(close)} className="hover:bg-surface/50">
              <X className="size-5" aria-hidden />
            </IconButton>
          </div>
        </Strip>
      )}
    </>
  );
}
