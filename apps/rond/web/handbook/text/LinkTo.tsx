import { Button, IconButton, Input, useErrorText } from "@rond/ui";
import type { Editor } from "@tiptap/core";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { safeHref } from "../../../shared/handbook/format";
import { looksSecret } from "./secret";
import { Strip } from "./Toolbar";

const WITH_SCHEME = /^(?:https?:\/\/|mailto:|tel:)/i;
/** The address that somebody typed or pasted, or null when it is no address. What is on the network of the studio itself mostly has no certificate: that gets http. */
export function addressIn(words: string): string | null {
  if (/\s/.test(words)) return null;
  if (WITH_SCHEME.test(words)) return safeHref(words);
  if (/^[^@/:]+@[\w-]+(?:\.[\w-]+)+$/.test(words)) return safeHref(`mailto:${words}`);
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?:[:/]|$)|^[\w-]+:\d+(?:\/|$)|^[\w.-]+\.(?:local|lan)(?:[:/]|$)/i.test(words)) return safeHref(`http://${words}`);
  return /^[\w-]+(?:\.[\w-]+)*\.\p{L}{2,}(?:[:/?#]|$)/u.test(words) ? safeHref(`https://${words}`) : null;
}
/** An address as people read it. */
export const short = (href: string) => href.replace(/^(?:https?:\/\/|mailto:|tel:)/, "").replace(/\/$/, "");

/** Looks for an article, or takes an address. Without words that are selected, the title of the article or the address becomes the text. */
export function LinkTo({ editor, onFind, onMissing, onClose }: { editor: Editor; onFind(q: string): Promise<{ id: number; title: string }[]>; onMissing(title: string): Promise<number>; /** Back to the text. */ onClose(): void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { from, to, empty } = editor.state.selection;
  const now = editor.getAttributes("link").href as string | undefined;
  const [q, setQ] = useState(() => {
    if (now) return now.startsWith("/") ? "" : now;
    const words = editor.state.doc.textBetween(from, to, "\n");
    return words.length <= 60 && !words.includes("\n") ? words : "";
  });
  const [found, setFound] = useState<{ id: number; title: string }[]>([]);
  const [error, setError] = useState<unknown>();
  const [isBusy, setBusy] = useState(false);
  const words = q.trim();
  const address = addressIn(words);
  useEffect(() => {
    if (words.length < 2 || address) return setFound([]);
    let isOld = false;
    const timer = setTimeout(() => void onFind(words).then((all) => isOld || setFound(all.slice(0, 4)), () => undefined), 200);
    return () => {
      isOld = true;
      clearTimeout(timer);
    };
  }, [words]);

  const link = (href: string, title: string) => {
    const chain = editor.chain();
    if (now) chain.extendMarkRange("link").setLink({ href });
    else if (empty) chain.insertContent({ type: "text", text: title, marks: [{ type: "link", attrs: { href } }] });
    else chain.setLink({ href });
    chain.run();
    onClose();
  };
  const missing = async () => {
    setBusy(true);
    try {
      link(`/handbook/${await onMissing(words)}`, words);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  const choices = [
    ...(address ? [{ key: "address", name: t("articleText.linkTo.address", { address: short(address) }), act: () => link(address, short(address)) }] : []),
    ...found.map(({ id, title }) => ({ key: String(id), name: title, act: () => link(`/handbook/${id}`, title) })),
    // The last one, whatever was found: an article with nearly the same title is another article.
    ...(words.length > 1 && !address && !WITH_SCHEME.test(words) ? [{ key: "missing", name: t("articleText.linkTo.missing", { title: words }), act: () => void missing() }] : []),
  ];
  const secret = address && looksSecret(words)[0];
  return (
    <Strip role="group" aria-label={t("articleText.bar.link")} className="flex-col items-stretch gap-3">
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          maxLength={2000}
          value={q}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setQ(e.target.value);
            setError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!isBusy) choices[0]?.act();
          }}
          placeholder={t("articleText.linkTo.find")}
          aria-label={t("articleText.linkTo.find")}
        />
        <IconButton label={t("common.close")} onClick={onClose} className="hover:bg-surface">
          <X className="size-5" aria-hidden />
        </IconButton>
      </div>
      {(WITH_SCHEME.test(words) && !address) || error ? <p role="alert" className="font-semibold text-bad">{error ? errorText(error) : t("errors.link_not_allowed")}</p> : null}
      {secret && (
        <p role="alert">
          <strong className="font-mono break-all">{secret}</strong> <strong>{t("articleText.secret.looks")}</strong> {t("articleText.secret.article")}
        </p>
      )}
      {(choices.length > 0 || now) && (
        <div className="flex flex-wrap gap-2">
          {choices.map(({ key, name, act }) => (
            <Button key={key} variant="secondary" size="sm" loading={isBusy && key === "missing"} onClick={act} className="max-w-full text-left whitespace-normal! pointer-coarse:min-h-11 [overflow-wrap:anywhere]">
              {name}
            </Button>
          ))}
          {now && (
            <Button
              variant="ghost"
              size="sm"
              className="pointer-coarse:min-h-11"
              onClick={() => {
                editor.chain().extendMarkRange("link").unsetLink().run();
                onClose();
              }}
            >
              {t("articleText.linkTo.remove")}
            </Button>
          )}
        </div>
      )}
    </Strip>
  );
}
