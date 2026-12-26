import { Lightbox, copyText, cx } from "@rond/ui";
import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { safeHref, type Block, type Doc, type Inline, type Item } from "../../../shared/handbook/format";
import { inlineText, nameOf } from "../../../shared/handbook/text";

type Picture = Extract<Block, { type: "image" }>["attrs"];
/** What happens when somebody clicks on a picture. */
type Open = (picture: Picture) => void;

export const pictureUrl = (id: string) => `/api/attachments/${id}`;
const hrefOf = (piece: Inline | undefined) => (piece?.type === "text" ? piece.marks?.find((mark) => mark.type === "link")?.attrs.href : undefined);

/** What paper shows behind a link. Nothing when the words are the address already. */
function addressOf(href: string, words: string) {
  const address = href.startsWith("/") ? location.host + href : href.replace(/^(?:https?:\/\/|mailto:|tel:)/, "").replace(/\/$/, "");
  return words.includes(address) ? undefined : address;
}

function Address({ href, words, children }: { href: string; words: string; children: ReactNode }) {
  const from = (useLocation().state as { from?: string } | null)?.from;
  const address = addressOf(href, words);
  // Where somebody was searching goes along, for the way back.
  if (href.startsWith("/")) {
    return (
      <Link to={href} state={{ from }} data-address={address}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" data-address={address}>
      {children}
    </a>
  );
}

/** An address goes on on the next line after its "//", so a table with addresses fits on a phone. */
const breakable = (code: string) => code.split("//").flatMap((part, i) => (i ? ["//", <wbr key={i} />, part] : part));

function Piece({ piece }: { piece: Inline }) {
  if (piece.type === "hardBreak") return <br />;
  const is = (type: "bold" | "code") => piece.marks?.some((mark) => mark.type === type);
  const text = is("code") ? <code>{breakable(piece.text)}</code> : piece.text;
  return is("bold") ? <strong>{text}</strong> : text;
}

function Words({ content = [] }: { content?: readonly Inline[] }) {
  const parts: ReactNode[] = [];
  for (let i = 0; i < content.length; ) {
    // Pieces with the same address are one link, also when one word of it is bold.
    let end = i + 1;
    while (hrefOf(content[i]) && hrefOf(content[end]) === hrefOf(content[i])) end++;
    const pieces = content.slice(i, end);
    const words = pieces.map((piece, j) => <Piece key={j} piece={piece} />);
    const href = safeHref(hrefOf(content[i]));
    parts.push(
      href ? (
        <Address key={i} href={href} words={inlineText(pieces)}>
          {words}
        </Address>
      ) : (
        <Fragment key={i}>{words}</Fragment>
      ),
    );
    i = end;
  }
  return parts;
}

function Command({ text }: { text: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const copy = async (code: Element) => {
    // An empty line at the end would start the command as soon as somebody pastes it.
    if (!(await copyText(text.trimEnd(), code))) return;
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <pre>
      <code>{text}</code>
      <button type="button" aria-label={t(done ? "common.copied" : "articleText.copyCommand")} onClick={(e) => void copy(e.currentTarget.previousElementSibling!)}>
        <span>{t(done ? "common.copied" : "articleText.copy")}</span>
      </button>
    </pre>
  );
}

/** A picture, and when `onOpen` is there it is a button. Not lazy: somebody who walks to a cellar without reception needs them all, and so does paper. By `data-id` the editor knows it when somebody copies it. */
function Image({ picture, onOpen }: { picture: Picture; onOpen?: Open }) {
  const { t } = useTranslation();
  const { id, alt, width, height } = picture;
  const same = { className: "picture", style: { "--ratio": width / height } as CSSProperties, children: <img src={pictureUrl(id)} alt={alt} width={width} height={height} data-id={id} /> };
  return onOpen ? <button {...same} type="button" aria-label={[t("articleText.enlarge"), alt].filter(Boolean).join(": ")} onClick={() => onOpen(picture)} /> : <div {...same} />;
}

/**
 * What it says is the key, with a number for the second one that is the same. So what a colleague changed is replaced as
 * a whole: React trips over a text that it has to change on a page that the browser translated. A list to tick off
 * stays, and does the same with its lines: what is ticked and did not change keeps its tick.
 */
function keysOf(content: readonly { type: string }[]) {
  const times = new Map<string, number>();
  return content.map((part) => {
    const says = part.type === "taskList" ? part.type : JSON.stringify(part);
    const time = (times.get(says) ?? 0) + 1;
    times.set(says, time);
    return `${time} ${says}`;
  });
}

function Part({ block, onOpen }: { block: Block; onOpen?: Open }) {
  const { t } = useTranslation();
  switch (block.type) {
    case "paragraph":
      return (
        <p>
          <Words content={block.content} />
        </p>
      );
    case "heading":
      return (
        <h2>
          <Words content={block.content} />
        </h2>
      );
    case "bulletList":
    case "orderedList": {
      const List = block.type === "bulletList" ? "ul" : "ol";
      return (
        <List>
          {block.content.map((item, i) => (
            <li key={i}>
              <Blocks content={item.content} onOpen={onOpen} />
            </li>
          ))}
        </List>
      );
    }
    case "taskList": {
      const keys = keysOf(block.content);
      return (
        <ul data-type="taskList">
          {block.content.map((item, i) => {
            const [first, ...more] = item.content;
            return (
              <li key={keys[i]} data-type="taskItem">
                <label>
                  <input type="checkbox" />
                  <span>{first?.type === "paragraph" && <Words content={first.content} />}</span>
                </label>
                <Blocks content={more} onOpen={onOpen} />
              </li>
            );
          })}
        </ul>
      );
    }
    case "codeBlock":
      return <Command text={inlineText(block.content)} />;
    case "image":
      return <Image picture={block.attrs} onOpen={onOpen} />;
    case "callout":
      return (
        <div role="group" aria-label={t(`articleText.${block.attrs.kind}`)} data-callout={block.attrs.kind}>
          <p data-label>{t(`articleText.${block.attrs.kind}`)}</p>
          <Blocks content={block.content} onOpen={onOpen} />
        </div>
      );
    case "table":
      return (
        <div className="wide" role="group" aria-label={t("articleText.bar.table")} tabIndex={0}>
          <table>
            <tbody>
              {block.content.map((row, i) => (
                <tr key={i}>
                  {row.content.map((cell, j) => {
                    const inside = <Blocks content={cell.content} onOpen={onOpen} />;
                    if (cell.type === "tableCell") return <td key={j}>{inside}</td>;
                    return (
                      <th key={j} scope={row.content.every(({ type }) => type === "tableHeader") ? "col" : "row"}>
                        {inside}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export const Blocks = ({ content, onOpen }: { content: readonly Block[]; onOpen?: Open }) => content.map((block, i) => <Part key={i} block={block} onOpen={onOpen} />);

interface Steps {
  done: ReadonlySet<number>;
  onToggle(step: number): void;
}

/** One step. Bold words at the beginning are its name, and stand on a line of their own. */
function Step({ item, step, current, steps, onOpen }: { item: Item; step: number; /** The first one that is not done. */ current: boolean; steps?: Steps; onOpen: Open }) {
  const { t } = useTranslation();
  const { name, rest } = nameOf(item);
  const [first, ...more] = item.content;
  const words = rest ?? (first?.type === "paragraph" ? first.content : []);
  const done = !!steps?.done.has(step);
  return (
    <li id={`step-${step}`} className={cx(done && "done", current && "current")}>
      {steps ? (
        <button type="button" aria-pressed={done} onClick={() => steps.onToggle(step)} className={cx("name", !rest && "whole")}>
          <span className="sr-only">{t("articleText.step", { step })}</span> <span>{name}</span>
        </button>
      ) : (
        rest && <p className="name">{name}</p>
      )}
      {!!words?.length && (
        <p>
          <Words content={words} />
        </p>
      )}
      <Blocks content={more} onOpen={onOpen} />
    </li>
  );
}

/** On paper an article is always light. */
function useLightPaper() {
  useEffect(() => {
    const { dataset } = document.documentElement;
    let dark = false;
    const before = () => {
      if (dataset.theme !== "dark") return;
      dark = true;
      dataset.theme = "light";
    };
    const after = () => {
      if (dark) dataset.theme = "dark";
      dark = false;
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
}

/** Shows an article. Every numbered list at the top is a row of steps. */
export function ArticleText({
  doc,
  steps,
}: {
  doc: Doc;
  /** Only on the page of a how-to. Without it a step has a number, and no button. */
  steps?: Steps;
}): ReactNode {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Picture | null>(null);
  useLightPaper();
  let step = 0;
  let current = 1;
  while (steps?.done.has(current)) current++;
  const keys = keysOf(doc.content);
  return (
    <div className={cx("article", steps && "howto")}>
      {doc.content.map((block, i) => {
        if (block.type === "heading") {
          return (
            // The same id as in headingsOf().
            <h2 key={keys[i]} id={`part-${i}`}>
              <Words content={block.content} />
            </h2>
          );
        }
        if (block.type !== "orderedList") return <Part key={keys[i]} block={block} onOpen={setOpen} />;
        const items = keysOf(block.content);
        return (
          <ol key={step}>
            {block.content.map((item, j) => {
              step++;
              return <Step key={items[j]} item={item} step={step} current={!!steps && step === current} steps={steps} onOpen={setOpen} />;
            })}
          </ol>
        );
      })}
      {open && <Lightbox pictures={[{ ...open, src: pictureUrl(open.id), small: pictureUrl(open.id), name: open.alt || t("articleText.picture") }]} start={0} onClose={() => setOpen(null)} />}
    </div>
  );
}
