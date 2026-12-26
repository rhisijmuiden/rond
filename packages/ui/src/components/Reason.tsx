import { useEffect, useRef } from "react";
import { useErrorText } from "../errors";
import { isInFront, openDialog } from "./Dialog";
import { Alert } from "./ui";

/**
 * Why a form was not sent. When that is news it comes into sight, with the button below it: whoever scrolled on has to
 * know. Behind a dialog it does so once that closes. A dialog that opens because of it starts there: somebody can be
 * typing something else on the page at that moment.
 */
export function Reason({ form: { error, isNews } }: { form: { error: unknown; isNews: () => boolean } }) {
  const errorText = useErrorText();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const show = () => {
      if (!box.current || !isNews()) return;
      if (!isInFront(box.current)) return openDialog()?.addEventListener("close", show, { once: true });
      // A moment later, because a page that just opened goes to its top first.
      requestAnimationFrame(() => box.current?.scrollIntoView({ block: "nearest" }));
    };
    show();
  }, [isNews]);
  return (
    <div ref={box} tabIndex={-1} data-autofocus className="scroll-mt-5 scroll-mb-40 outline-none">
      <Alert tone="bad">{errorText(error)}</Alert>
    </div>
  );
}
