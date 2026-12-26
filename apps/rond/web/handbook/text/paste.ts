import { Fragment, Slice } from "@tiptap/pm/model";
import { LIMITS, safeHref, takes } from "../../../shared/handbook/format";

const GONE = "style,script,meta,link,title,xml,iframe,object,embed,svg,math,template,noscript,button,select,textarea,video,audio,canvas,input,colgroup,p[data-label],.sr-only,.EOP,.confluence-information-macro-icon,[data-panel-icon]";
const HEADINGS = "h1,h2,h3,h4,h5,h6";
const BLOCK = `p,div,ul,ol,li,table,pre,blockquote,section,article,aside,${HEADINGS}`;
/** A document in which nothing runs or loads. The policy is for Trusted Types, in case Rond ever switches those on. */
const types = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: object): { createHTML(html: string): string } } }).trustedTypes;
const policy = types?.createPolicy("rond-paste", { createHTML: (html: string) => html });
const inert = (html: string) => new DOMParser().parseFromString(policy?.createHTML(html) ?? html, "text/html");
const styleOf = (el: Element) => el.getAttribute("style") ?? "";

function rename(el: Element, name: string): HTMLElement {
  const next = el.ownerDocument.createElement(name);
  next.append(...el.childNodes);
  el.replaceWith(next);
  return next;
}
const unwrap = (el: Element) => el.replaceWith(...el.childNodes);
/** What a heading is in a place where no heading can be. */
function boldLine(el: Element) {
  const line = rename(el, "p");
  const bold = el.ownerDocument.createElement("strong");
  bold.append(...line.childNodes);
  line.append(bold);
}
const isEmpty = (el: Element) => !el.textContent?.trim() && !el.querySelector("img");

/** Word has no lists on the clipboard, only lines that say "I am level 2 of list 1" and begin with a typed bullet or number. */
function wordLists(doc: Document) {
  // Word in the browser has a list for every line. This makes the same of it.
  for (const li of doc.querySelectorAll<HTMLElement>("li[data-aria-level]")) {
    const list = li.parentElement!;
    const line = doc.createElement("p");
    line.setAttribute("style", `mso-list:l${li.dataset.listid} level${li.dataset.ariaLevel}`);
    const sign = doc.createElement("span");
    sign.setAttribute("style", "mso-list:ignore");
    sign.textContent = list.tagName === "OL" ? "1." : "-";
    line.append(sign, ...(li.querySelector("p") ?? li).childNodes);
    list.before(line);
    li.remove();
  }
  const open: { level: number; list: Element; which: string }[] = [];
  for (const line of doc.querySelectorAll<HTMLElement>(`p,${HEADINGS}`)) {
    const [, which, depth] = /mso-list:\s*l(\d+)\s+level(\d+)/i.exec(styleOf(line)) ?? [];
    const bullet = [...line.querySelectorAll("span")].find((span) => /mso-list:\s*ignore/i.test(styleOf(span)));
    const sign = bullet?.textContent?.trim() ?? "";
    if (!which || line.tagName !== "P") {
      // A heading with a number is still a heading.
      if (bullet) bullet.textContent = `${sign} `;
      open.length = 0;
      continue;
    }
    bullet?.remove();
    const level = Number(depth);
    while (open.length && (open.at(-1)!.level > level || (open.at(-1)!.level === level && open.at(-1)!.which !== which))) open.pop();
    if (open.at(-1)?.level !== level) {
      const list = doc.createElement(/^\(?(?:\d+|[a-z]{1,4})[.)]/i.test(sign) ? "ol" : "ul");
      const parent = open.at(-1)?.list.lastElementChild;
      if (parent) parent.append(list);
      else line.before(list);
      open.push({ level, list, which });
    }
    const item = doc.createElement("li");
    open.at(-1)!.list.append(item);
    item.append(line);
  }
}

/** Boxes, lists to tick and commands, as Confluence, GitHub, Google Docs and programs for code have them. */
function others(body: HTMLElement) {
  for (const panel of body.querySelectorAll("[data-panel-type],.confluence-information-macro,.panel:not(.code)")) {
    if (/warning|note|error/i.test(`${panel.getAttribute("data-panel-type")} ${panel.className}`)) panel.setAttribute("data-callout", "careful");
  }
  for (const list of body.querySelectorAll("[data-task-list-local-id]")) {
    list.querySelectorAll("[data-task-state]").forEach((task) => rename(task, "li").setAttribute("role", "checkbox"));
    rename(list, "ul");
  }
  for (const li of body.querySelectorAll("ul.inline-task-list > li,li.task-list-item,li[role=checkbox]")) {
    li.querySelector("img[aria-roledescription=checkbox]")?.remove();
    li.setAttribute("data-type", "taskItem");
    li.closest("ul")?.setAttribute("data-type", "taskList");
  }
  const byStyle = ["white-space: pre;", "white-space:pre;"].map((style) => `div[style*=monospace][style*="${style}"]`);
  for (const code of body.querySelectorAll(["pre", "div.code", "div.code-block", "[data-node-type=codeBlock]", ...byStyle].join())) {
    code.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    code.querySelectorAll(":scope > div,:scope > code > div").forEach((line) => line.append("\n"));
    const lines = code.querySelectorAll(".line,[data-ds--code--row]");
    const pre = body.ownerDocument.createElement("pre");
    pre.textContent = (lines.length && code.tagName !== "PRE" ? [...lines].map((line) => line.textContent).join("\n") : code.textContent!).replace(/\n+$/, "");
    code.replaceWith(pre);
  }
}

/** No table can be in a step or a box. That ends above the table, and what comes after it goes on below. */
function liftOut(table: Element) {
  for (let parent = table.parentElement!; parent.closest("ul,ol,[data-callout]"); parent = table.parentElement!) {
    const rest = parent.cloneNode(false) as Element;
    while (table.nextSibling) rest.append(table.nextSibling);
    parent.after(table, rest);
    if (parent.tagName === "LI" || isEmpty(rest)) unwrap(rest);
  }
}

function tables(body: HTMLElement) {
  const inLayout = new Set<Element>();
  for (const table of body.querySelectorAll("table")) {
    if (table.caption) table.before(rename(table.caption, "p"));
    const cells = [...table.rows].flatMap((row) => [...row.cells]);
    const inner = table.querySelectorAll("table");
    // A mail uses tables to put things in their place. What is in them are ordinary lines.
    if (cells.length > 1 && table.getAttribute("role") !== "presentation" && !inner.length && !(inLayout.has(table) && table.rows.length === 1)) liftOut(table);
    else {
      inner.forEach((one) => inLayout.add(one));
      table.replaceWith(...cells.map((cell) => rename(cell, "div")));
    }
  }
  for (const { rows } of body.querySelectorAll("table")) {
    /** For each column: in how many rows below this one the cell still goes on. */
    const down: number[] = [];
    for (const row of rows) {
      const name = row.querySelector("th") && !row.querySelector("td") ? "th" : "td";
      let column = 0;
      const put = (before: Element | null, left: number) => {
        row.insertBefore(body.ownerDocument.createElement(name), before);
        down[column++] = left;
      };
      const skip = (before: Element | null) => {
        while (down[column]! > 0) put(before, down[column]! - 1);
      };
      // Merged cells: the words are in the first one, the others are empty.
      for (const cell of [...row.cells]) {
        skip(cell);
        const { colSpan, rowSpan, nextElementSibling } = cell;
        const end = Math.min(column + colSpan, LIMITS.columns);
        down[column++] = rowSpan - 1;
        while (column < end) put(nextElementSibling, rowSpan - 1);
      }
      skip(null);
    }
  }
}

function pictureFrom(src: string): File | null {
  const [, type, data] = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-z0-9+/=\s]+)$/i.exec(src) ?? [];
  if (!type || !data) return null;
  try {
    // Not with fetch(): the CSP does not let a page fetch a data: address.
    return new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], `picture.${type.slice(6)}`, { type });
  } catch {
    return null;
  }
}

/** Where a link really goes. Outlook puts an address of its own around it, with a few hundred characters that say nothing. */
function hrefOf(link: Element) {
  const href = safeHref(link.getAttribute("href"));
  return href && /^https:\/\/[\w.-]+\.safelinks\.protection\.outlook\.com\//.test(href) ? safeHref(new URL(href).searchParams.get("url")) : href;
}

/** The pictures of this editor that are on their way. */
export interface Pictures {
  has(key: string): boolean;
  /** Gives the key of a new one. */
  add(file: File): string;
}

/**
 * Makes plain HTML of what Word, Confluence, Google Docs, a mail or a web page puts on the clipboard. The editor reads the
 * rest with its own short list; this only saves what it would not recognise. `lost`: pictures that the browser may not get for us.
 */
export function cleanHtml(html: string, pictures: Pictures): { html: string; lost: number } {
  let lost = 0;
  const doc = inert(html);
  const { body } = doc;
  const each = (selector: string, change: (el: HTMLElement) => void) => body.querySelectorAll<HTMLElement>(selector).forEach(change);

  // From an article of ours: the name of a step, and a picture that opens large.
  each("button.name:not(.whole)", boldLine);
  each("button:has(img)", unwrap);
  each(`${GONE},[style*='display:none' i],[style*='display: none' i],[hidden]`, (el) => el.remove());
  wordLists(doc);
  others(body);
  tables(body);
  // Google Docs has a list within a list, instead of within an item of it.
  each("ul > ul,ul > ol,ol > ul,ol > ol", (list) => list.previousElementSibling?.append(list));
  each("[data-callout]", (box) => {
    if (box.parentElement!.closest("li,td,th,[data-callout]") || !takes("callout", "kind", box.dataset.callout)) box.removeAttribute("data-callout");
  });
  each(`${HEADINGS},[role=heading],p.MsoTitle`, (heading) => {
    if (heading.closest("li,td,th,[data-callout]")) boldLine(heading);
    else rename(heading, "h2");
  });

  each("img", (el) => {
    const img = el as HTMLImageElement;
    if (takes("image", "id", img.dataset.id) || pictures.has(img.dataset.waiting ?? "")) return;
    const file = pictureFrom(img.getAttribute("src") ?? "");
    if (file) {
      img.dataset.waiting = pictures.add(file);
      return;
    }
    // Emoji and icons are pictures too on many pages: their name will do.
    const isSmall = parseInt(img.getAttribute("width") ?? img.style.width) <= 32 || /^\p{Extended_Pictographic}/u.test(img.alt);
    if (!isSmall) lost++;
    img.replaceWith(isSmall ? img.alt : "");
  });

  for (const el of body.querySelectorAll<HTMLElement>("*")) {
    const style = styleOf(el);
    if (el.tagName === "A") {
      const href = hrefOf(el);
      if (!href || !el.textContent?.trim()) unwrap(el);
      else {
        for (const { name } of [...el.attributes]) el.removeAttribute(name);
        el.setAttribute("href", href);
      }
    } else if (el.matches(`${BLOCK},td,th,tr,tbody,thead,tfoot,img,br,code`)) {
      const known = el.tagName === "IMG" ? /^(data-(id|waiting)|alt|width|height)$/ : /^data-(type|callout|pm-slice)$/;
      for (const { name } of [...el.attributes]) if (!known.test(name)) el.removeAttribute(name);
    } else {
      // Google Docs puts everything in <b style="font-weight:normal">, and bold is a <span style="font-weight:700">.
      const bold = /font-weight:\s*(bold|[6-9]00)/i.test(style) || (/^(B|STRONG)$/.test(el.tagName) && !/font-weight:\s*(normal|[1-5]00)/i.test(style));
      const mono = /^(KBD|SAMP|TT)$/.test(el.tagName);
      if (el.querySelector(BLOCK) || !(bold || mono)) unwrap(el);
      else rename(el, bold ? "strong" : "code");
    }
  }
  const texts = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode as Text;
    node.data = node.data.replace(/[\u00ad\u200b\u2060\ufeff]/g, "");
  }
  // A line with only a picture in it: without this, an empty line stays above the picture.
  each("p:has(img)", (line) => line.textContent!.trim() || unwrap(line));
  // From an editor like ours an empty line is meant to be there.
  if (!body.querySelector("[data-pm-slice]")) each("p,h2,pre,li,div,ul,ol", (el) => isEmpty(el) && el.remove());
  return { html: body.innerHTML, lost };
}

/** Two spaces in a row are kept apart by one that is not an ordinary one. A command does not work with that, and nobody sees it. */
export function ordinarySpaces(slice: Slice): Slice {
  const of = (content: Fragment): Fragment =>
    Fragment.from(content.content.map((node) => (node.isText ? node.type.schema.text(node.text!.replace(/\u00a0/g, " "), node.marks) : node.copy(of(node.content)))));
  return new Slice(of(slice.content), slice.openStart, slice.openEnd);
}

/**
 * Word and Excel put a picture of the text next to the text. Whoever takes the picture first, gives people a photo of their
 * table. So a picture only counts when there are no words with it.
 */
export function filesIn(data: DataTransfer | null): File[] {
  const files = [...(data?.files ?? [])];
  const html = data?.getData("text/html");
  if (!files.length || !html) return files;
  const { body } = inert(html);
  body.querySelectorAll("style,script,title,xml").forEach((el) => el.remove());
  return body.textContent?.trim() ? [] : files;
}
