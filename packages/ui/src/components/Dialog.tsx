import { X } from "lucide-react";
import { useEffect, useId, useRef, type FormEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useErrorText } from "../errors";
import { cover } from "../sending";
import { useSaving } from "../useSaving";
import { Alert, Button, cx } from "./ui";

/** Opens a native <dialog> as a modal while the component is there. Focus starts on [data-autofocus] or the first field and returns to where it was. */
export function useModal(ref: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    dialog.showModal();
    const uncover = cover();
    (dialog.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.querySelector<HTMLElement>("input:enabled, select:enabled, textarea:enabled") ?? dialog).focus();
    return () => {
      dialog.close();
      uncover();
      before?.focus({ preventScroll: true }); // the page behind it can have moved to something that has to be read
    };
  }, [ref]);
}

/** The one that is open, or the last one of them. */
export const openDialog = () => [...document.querySelectorAll("dialog[open]")].at(-1) ?? null;
/** Whether somebody can get at it: what is behind an open dialog stays as it is. */
export const isInFront = (el: Element) => el.closest("dialog") === openDialog();

interface DialogProps {
  title: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  /** Makes the dialog a form: Enter submits it. */
  onSubmit?: () => void;
  /** Something is on its way. It cannot be closed until then, because it has to tell how that ended. */
  busy?: boolean;
  /** "full": room for two columns. It hangs from the top, so what is in it stays where it is when something comes in, and a press beside it always closes it. */
  wide?: boolean | "full";
  /** Around the title: a picture before it, lines under it and buttons after it. */
  before?: ReactNode;
  under?: ReactNode;
  after?: ReactNode;
  /** The focus starts at the title: for a dialog to read, where the only field is at the bottom. */
  atTitle?: boolean;
}

/**
 * A modal on the native <dialog>: the browser keeps the focus inside, closes on Escape and blocks the page behind it.
 * A press beside it closes it too, until something in it was changed: such a press is often an accident.
 * Render it only while it is open.
 */
export function Dialog({ title, children, footer, onClose, onSubmit, busy, wide, before, under, after, atTitle }: DialogProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const changed = useRef(false);
  const from = useRef<Element>(null);
  useModal(ref);
  // The field that Enter was pressed in is off while it is busy, and loses the focus by that.
  useEffect(() => {
    if (!busy && document.activeElement === document.body) (from.current as HTMLElement | null)?.focus({ preventScroll: true }); // what it says can be further on
  }, [busy]);
  // What had the focus can be gone after a press, such as a button that did its work. Then the keyboard would start at nothing.
  useEffect(() => {
    if (!busy && document.activeElement === document.body && openDialog() === ref.current) ref.current?.focus({ preventScroll: true });
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    changed.current = true; // it can say why it failed now
    from.current = document.activeElement;
    onSubmit?.();
  };
  const close = () => !busy && onClose();
  const full = wide === "full";
  const Body = onSubmit ? "form" : "div";
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      tabIndex={-1}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return; // no file was picked, or a picture that was opened large closes
        e.preventDefault();
        close();
      }}
      onClose={(e) => {
        if (e.currentTarget.open) return; // that picture again, and in development every dialog opens twice
        // When Escape is pressed again, Chrome closes it without asking.
        if (busy) e.currentTarget.showModal();
        else onClose();
      }}
      // The second press of a double click on the button that opened it lands here as well.
      onMouseDown={(e) => e.target === e.currentTarget && e.detail < 2 && (full || !changed.current) && close()}
      className={cx(
        full && "@container",
        "dialog m-auto w-[calc(100%-2rem)] flex-col rounded-xl border border-line bg-surface p-0 text-fg shadow-2xl outline-none open:flex",
        "max-md:mb-0 max-md:w-full max-md:max-w-none max-md:rounded-b-none",
        full ? "max-h-[calc(100dvh-1rem)] md:mt-[max(1rem,6dvh)] md:max-h-[calc(100dvh-max(2rem,8dvh))] md:max-w-[980px]" : cx("max-h-[calc(100dvh-2rem)]", wide ? "md:max-w-3xl" : "md:max-w-[560px]"),
      )}
    >
      {/* Zoomed in so far, or with letters so large, that only a few lines fit, all of it scrolls instead of a slit in the middle. */}
      <Body onSubmit={onSubmit && submit} noValidate={onSubmit ? true : undefined} className={cx("flex min-h-0 flex-col [overflow-wrap:anywhere]", full ? "@max-[21rem]:shrink-0 [@media(max-height:26rem)]:shrink-0" : "[@media(max-height:18rem)]:shrink-0")}>
        {/* With something around it on a very narrow screen, or with large letters, the title gets a line of its own. */}
        <div className={cx("flex items-start px-5 pt-5 md:px-7", full ? "gap-3 pb-4 max-md:*:first:w-11 md:gap-x-4 md:pt-7 md:pb-5 @max-[21rem]:flex-wrap" : "justify-between gap-4 pb-1 md:pt-6")}>
          {before}
          <div className={cx("min-w-0", full && "flex-1 self-center @max-[21rem]:order-1 @max-[21rem]:basis-full")}>
            <h2 id={titleId} data-autofocus={atTitle || undefined} tabIndex={atTitle ? -1 : undefined} className={cx("leading-tight tracking-tight outline-none!", full ? "text-xl hyphens-auto md:text-[1.625rem]" : "text-[1.375rem]")}>
              {title}
            </h2>
            {under}
          </div>
          {after && <div className="@max-[21rem]:order-2">{after}</div>}
          <button type="button" disabled={busy} onClick={onClose} aria-label={t("common.close")} className={cx("-mt-1.5 -mr-2 grid size-11 shrink-0 place-items-center rounded-md text-muted enabled:hover:bg-surface-2 enabled:hover:text-fg disabled:opacity-50", full && "@max-[21rem]:ml-auto")}>
            <X className="size-5" />
          </button>
        </div>
        <div
          onChange={() => (changed.current = true)}
          onClick={(e) => (changed.current ||= !!(e.target as Element).closest("button"))} // such as a switch
          className="min-h-0 flex-1 scroll-py-4 overflow-y-auto px-5 py-4 md:px-7"
        >
          {children}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-line px-5 py-4 md:px-7">{footer}</div>
      </Body>
    </dialog>
  );
}

/** For what a dialog says about how it went: in a low window that can be out of sight. */
export const intoSight = (box: HTMLElement | null) => box?.scrollIntoView({ block: "nearest" });

/** Asks before something that cannot be undone. `onConfirm` may throw: the reason is shown and the dialog stays open. */
export function ConfirmDialog({ title, children, action, onConfirm, onClose }: { title: string; children: ReactNode; /** Text on the button, naming what happens. */ action: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { busy, error, save } = useSaving({ title, text: "sending.notDone" });
  const confirm = () =>
    save(async () => {
      await onConfirm();
      onClose();
    });
  return (
    <Dialog
      title={title}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose} data-autofocus>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void confirm()}>
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p>{children}</p>
        {!!error && (
          <Alert ref={intoSight} tone="bad">
            {errorText(error)}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}
