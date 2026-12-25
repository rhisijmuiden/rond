import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useErrorText } from "../errors";
import { Alert, Button, cx } from "./ui";

/** Opens a native <dialog> as a modal while the component is there. Focus starts on [data-autofocus] or the first field and returns to where it was. */
export function useModal(ref: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.querySelector<HTMLElement>("input:enabled, select:enabled, textarea:enabled") ?? dialog).focus();
    return () => {
      dialog.close();
      before?.focus();
    };
  }, [ref]);
}

interface DialogProps {
  title: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  /** Makes the dialog a form: Enter submits it. */
  onSubmit?: () => void;
  wide?: boolean;
}

/**
 * A modal on the native <dialog>: the browser keeps the focus inside, closes on Escape and blocks the page behind it.
 * Render it only while it is open.
 */
export function Dialog({ title, children, footer, onClose, onSubmit, wide }: DialogProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModal(ref);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit?.();
  };
  const Body = onSubmit ? "form" : "div";
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      className={cx(
        "dialog m-auto w-[calc(100%-2rem)] rounded-xl border border-line bg-surface p-0 text-fg shadow-2xl outline-none",
        "max-h-[calc(100dvh-2rem)] max-md:mb-0 max-md:w-full max-md:max-w-none max-md:rounded-b-none",
        wide ? "md:max-w-3xl" : "md:max-w-[560px]",
      )}
    >
      {/* Zoomed in so far that only a few lines fit, all of it scrolls instead of a slit in the middle. */}
      <Body onSubmit={onSubmit && submit} noValidate={onSubmit ? true : undefined} className="flex max-h-[calc(100dvh-2rem)] flex-col [overflow-wrap:anywhere] [@media(max-height:18rem)]:max-h-none">
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-1 md:px-7 md:pt-6">
          <h2 id={titleId} className="min-w-0 text-[1.375rem] leading-tight tracking-tight">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label={t("common.close")} className="-mt-1.5 -mr-2 grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 md:px-7">{children}</div>
        <div className="flex flex-wrap justify-end gap-2.5 border-t border-line px-5 py-4 md:px-7">{footer}</div>
      </Body>
    </dialog>
  );
}

/** Asks before something that cannot be undone. `onConfirm` may throw: the reason is shown and the dialog stays open. */
export function ConfirmDialog({ title, children, action, onConfirm, onClose }: { title: string; children: ReactNode; /** Text on the button, naming what happens. */ action: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} data-autofocus>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={busy} onClick={confirm}>
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p>{children}</p>
        {error && <Alert tone="bad">{error}</Alert>}
      </div>
    </Dialog>
  );
}
