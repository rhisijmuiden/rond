import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Written } from "../../../shared/handbook/contract";
import { compare, words, type Change, type Piece } from "../../../shared/handbook/diff";
import { Blocks } from "./ArticleText";

/** A browser that translates the page puts other elements in the place of every text, so each piece has one of its own. */
const Pieces = ({ pieces }: { pieces: Piece[] }) =>
  pieces.map(({ kind, text }, i) => {
    const Tag = kind === "gone" ? "del" : kind === "new" ? "ins" : "span";
    return <Tag key={i}>{text}</Tag>;
  });

function Part({ change }: { change: Change }) {
  const { t } = useTranslation();
  const { block, step } = change;
  const words = change.kind === "changed" && <Pieces pieces={change.pieces} />;
  if (block.type === "orderedList") {
    return (
      <ol start={step}>
        <li>{words || <Blocks content={block.content[0]!.content} />}</li>
      </ol>
    );
  }
  if (!words) return <Blocks content={[block]} />;
  switch (block.type) {
    case "bulletList":
      return (
        <ul>
          <li>{words}</li>
        </ul>
      );
    case "taskList":
      return (
        <ul data-type="taskList">
          <li data-type="taskItem">
            <label>
              <input type="checkbox" />
              <span>{words}</span>
            </label>
          </li>
        </ul>
      );
    case "heading":
      return <h2>{words}</h2>;
    case "codeBlock":
      return (
        <pre>
          <code>{words}</code>
        </pre>
      );
    case "callout":
      return (
        <div data-callout={block.attrs.kind}>
          <p data-label>{t(`articleText.${block.attrs.kind}`)}</p>
          {words}
        </div>
      );
    default:
      return (
        <>
          {block.type === "image" && <Blocks content={[block]} />}
          <p>{words}</p>
        </>
      );
  }
}

/** What is different between two versions: title, other names, kind and text. Of what stayed the same it only shows what stands next to it. */
export function Changes({ before, after }: { before: Written; after: Written }): ReactNode {
  const { t } = useTranslation();
  const kind = (written: Written) => t(`articleText.changes.${written.kind}`);
  const fields: [name: string, pieces: Piece[]][] = [
    ["title", words(before.title, after.title)],
    ["alsoCalled", words(before.alsoCalled, after.alsoCalled)],
    ["kind", before.kind === after.kind ? [] : [{ kind: "gone", text: kind(before) }, { kind: "same", text: " " }, { kind: "new", text: kind(after) }]],
  ];
  const different = fields.filter(([, pieces]) => pieces.some((piece) => piece.kind !== "same"));
  const changes = compare(before, after);
  const far = changes.map((_, i) => changes.slice(Math.max(0, i - 1), i + 2).every((change) => change.kind === "same"));
  if (!different.length && far.every(Boolean)) return <p>{t("articleText.changes.none")}</p>;
  return (
    <div className="article changes">
      {different.map(([name, pieces]) => (
        <div key={name}>
          <strong>{t(`articleText.changes.${name}`)}</strong> <Pieces pieces={pieces} />
        </div>
      ))}
      {changes.map((change, i) => {
        if (!far[i]) {
          const Tag = change.kind === "gone" ? "del" : change.kind === "new" ? "ins" : "div";
          return (
            // For the same reason as in an article, its content is in the key.
            <Tag key={`${i} ${JSON.stringify(change)}`}>
              <Part change={change} />
            </Tag>
          );
        }
        if (far[i - 1]) return null;
        const until = far.indexOf(false, i);
        return (
          <div key={i} className="far">
            {t("articleText.changes.same", { count: (until < 0 ? changes.length : until) - i })}
          </div>
        );
      })}
    </div>
  );
}
