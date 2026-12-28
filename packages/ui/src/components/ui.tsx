import { AlertTriangle, Check, CheckCircle2, ChevronDown, CircleAlert, Copy, Info, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../session";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "border border-transparent bg-brand text-white hover:bg-brand-dark",
  secondary: "border border-line bg-surface hover:border-brand-light",
  ghost: "border border-transparent text-link hover:bg-surface-2",
  danger: "border border-transparent bg-danger text-white hover:brightness-90",
};

/** The look of a button, for links that act as one. */
export const buttonClass = (variant: Variant = "primary", size: "sm" | "md" = "md") =>
  cx(
    "inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap transition-colors disabled:opacity-50 aria-busy:opacity-50",
    "max-[19rem]:max-w-full max-[19rem]:py-1.5 max-[19rem]:whitespace-normal", // a phone with very large letters
    size === "sm" ? "min-h-10 px-3.5 text-small" : "min-h-11 px-4.5",
    VARIANTS[variant],
  );

/**
 * While it is `loading` a press does nothing. It is not `disabled` then: that would take the focus away.
 * The text is in an element of its own, because a browser that translates the page puts other elements in the place of
 * every text. React can then no longer put something in front of it, and the whole page would go.
 */
export function Button({ variant, size, loading, icon, className, children, onClick, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean; icon?: ReactNode }) {
  return (
    <button {...rest} type={type} aria-disabled={loading || undefined} aria-busy={loading || undefined} onClick={(e) => (loading ? e.preventDefault() : onClick?.(e))} className={cx(buttonClass(variant, size), className)}>
      {loading ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : icon}
      <span>{children}</span>
    </button>
  );
}

/** A small square button with only an icon; `label` is read aloud and shown as a tooltip. */
export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" {...rest} aria-label={label} title={label} className={cx("grid size-11 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-fg", className)}>
      {children}
    </button>
  );
}

/** One choice out of a few, side by side. Dark on the aubergine menu, neutral on a page. */
export function Segmented<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: { value: T; label: string; /** Read aloud after a short label such as "NL". */ title?: string }[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cx("grid auto-cols-[minmax(max-content,1fr)] grid-flow-col gap-[3px] rounded-[9px] bg-white/8 p-[3px]", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          aria-label={o.title && `${o.label}, ${o.title}`}
          onClick={() => onChange(o.value)}
          className={cx("min-h-9 rounded-[7px] px-1 text-small font-semibold transition-colors", o.value === value ? "bg-white text-ink" : "text-sidebar-fg hover:bg-white/8 hover:text-white")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A choice that is on or off, as in a row of filters. */
export function Pill({ on, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      aria-pressed={on}
      className={cx("min-h-10 rounded-md border px-3.5 py-1.5 text-left text-small font-semibold [overflow-wrap:anywhere] transition-colors", on ? "border-ink bg-ink text-white dark:border-fg dark:bg-fg dark:text-ink" : "border-line bg-surface hover:border-brand-light", className)}
    />
  );
}

export const Card = ({ className, children }: { className?: string; children: ReactNode }) => <section className={cx("rounded-lg border border-line bg-surface shadow-card", className)}>{children}</section>;

export function CardTitle({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex items-start justify-between gap-x-5 gap-y-3 max-md:flex-col">
      <div className="min-w-0 md:flex-1">
        <h2 className="text-lg leading-snug tracking-tight">{title}</h2>
        {description && <p className="mt-1 max-w-prose text-small text-muted">{description}</p>}
      </div>
      {actions}
    </header>
  );
}

/** One part of a settings page: what it is about on the left, the fields on the right. */
export function SettingsCard({ title, description, icon, children }: { title: ReactNode; description?: ReactNode; /** Shown before the title, e.g. a ring that closes when the part is filled in. */ icon?: ReactNode; children: ReactNode }) {
  return (
    <Card className="grid gap-x-10 gap-y-5 p-5 md:p-[22px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)]">
      <div className="flex gap-3">
        {icon}
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="text-lg leading-snug tracking-tight">{title}</h2>
          {description && <p className="mt-1 max-w-prose text-small text-muted">{description}</p>}
        </div>
      </div>
      <div className="min-w-0">{children}</div>
    </Card>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  const { info } = useSession();
  const app = info?.app.name;
  useEffect(() => {
    if (!app) return;
    document.title = `${title} | ${app}`;
    return () => void (document.title = app); // so the sign-in page does not tell what somebody was looking at
  }, [title, app]);
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-5">
      <div className="max-w-[720px] min-w-0 [overflow-wrap:anywhere]">
        <h1 className="text-[1.6875rem] leading-[1.15] tracking-[-0.02em] text-balance md:text-[2.125rem]">{title}</h1>
        {description && <p className="mt-1.5 text-muted">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** What a control needs to be tied to its label, hint and error. */
export interface ControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
}

export function Field({ label, hint, error, optional, children, className }: { label: ReactNode; hint?: ReactNode; /** What is wrong with the value; takes the place of the hint. */ error?: ReactNode; optional?: boolean; /** Spread the argument on the control. */ children: (control: ControlProps) => ReactNode; className?: string }) {
  const { t } = useTranslation();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const below = error || hint;
  const wrong = !!error;
  // The browser only brings the cursor into sight. In a low window, such as a phone with its keyboard, the reason is below that.
  const showWhy = () => box.current?.contains(document.activeElement) && box.current.lastElementChild!.scrollIntoView({ block: "nearest" });
  useEffect(() => void (wrong && showWhy()), [wrong]);
  return (
    <div ref={box} onFocus={() => wrong && requestAnimationFrame(showWhy)} className={cx("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="font-semibold">
        {label} {optional && <span className="font-normal text-muted">({t("common.optional")})</span>}
      </label>
      {children({ id, "aria-describedby": below ? `${id}-hint` : undefined, "aria-invalid": error ? true : undefined })}
      {below && (
        <p id={`${id}-hint`} className={cx("text-small", error ? "font-semibold text-bad" : "text-muted")}>
          {below}
        </p>
      )}
    </div>
  );
}

/* 16px for a finger, also on a phone on its side: below that iOS zooms in when a field gets the focus. */
const CONTROL = "w-full rounded-md border border-control bg-bg px-3 text-base text-fg transition-colors placeholder:text-muted hover:border-muted disabled:opacity-60 aria-invalid:border-bad md:pointer-fine:text-sm";
export const Input = ({ className, ...p }: ComponentProps<"input">) => <input {...p} className={cx(CONTROL, "h-[46px]", className)} />;
/** Grows along with the text, where the browser can do that. */
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea {...p} className={cx(CONTROL, "field-sizing-content max-h-[60dvh] min-h-28 py-2.5", className)} />;
/** For keys and certificates. */
export const CodeArea = (p: ComponentProps<"textarea">) => <Textarea spellCheck={false} {...p} className="font-mono pointer-fine:text-xs!" />;

const parseList = (text: string) => text.split(/[,;\s]+/).filter(Boolean);
/** A few short values in one field, separated by commas or spaces. */
export function ListInput({ values, onValues, ...rest }: Omit<ComponentProps<"input">, "value" | "onChange"> & { values: string[]; onValues: (v: string[]) => void }) {
  const [text, setText] = useState(values.join(", "));
  // The server may return the list in another form after saving.
  if (parseList(text).join() !== values.join()) setText(values.join(", "));
  return (
    <Input
      autoCapitalize="none"
      spellCheck={false}
      {...rest}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onValues(parseList(e.target.value));
      }}
    />
  );
}

export const Select = ({ className, ...p }: ComponentProps<"select">) => (
  <span className={cx("relative block", className)}>
    <select {...p} className={cx(CONTROL, "h-[46px] appearance-none truncate pr-9")} />
    <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
  </span>
);

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        id={id}
        aria-checked={checked}
        aria-describedby={description ? `${id}-hint` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx("relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50", checked ? "bg-brand" : "bg-control")}
      >
        <span className={cx("absolute top-0.75 left-0.75 size-4.5 rounded-full bg-white transition-transform", checked && "translate-x-5")} />
      </button>
      <div className="min-w-0">
        <label htmlFor={id} className={cx("block leading-6 font-semibold", !disabled && "cursor-pointer")}>
          {label}
        </label>
        {description && (
          <p id={`${id}-hint`} className="text-small text-muted">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

/** A tick box as a row of its own, large enough for a thumb. */
export function Tick({ checked, onChange, label, description, icon, group }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; /** Shown before the label. */ icon?: ReactNode; /** One out of a few: the name that they share. */ group?: string }) {
  return (
    <label className={cx("flex cursor-pointer items-start gap-3 rounded-md border px-3.5 py-3 transition-colors", checked ? "border-brand bg-brand-soft" : "border-line hover:border-brand-light")}>
      <input type={group ? "radio" : "checkbox"} name={group} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-[18px] shrink-0 accent-brand" />
      {icon}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="block font-semibold">{label}</span>
        {description && <span className="block text-small text-muted">{description}</span>}
      </span>
    </label>
  );
}

export type Tone = "neutral" | "brand" | "ok" | "warn" | "bad" | "info";
const TONES: Record<Tone, string> = {
  neutral: "bg-surface-2 text-fg",
  brand: "bg-brand-soft text-link",
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  info: "bg-info-soft text-info",
};
export const Chip = ({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) => (
  <span className={cx("inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-[3px] text-xs font-semibold whitespace-nowrap", TONES[tone], className)}>{children}</span>
);

/** What few people need: a line that opens. */
export function More({ title, className, children, ...rest }: Omit<ComponentProps<"details">, "title"> & { title: ReactNode }) {
  return (
    <details {...rest} className={cx("group rounded-md border border-line", className)}>
      {/* The row is in an element of its own: an older Safari cannot lay out the summary itself. */}
      <summary className="block list-none rounded-md transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <span className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 font-semibold">
          <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
          <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      <div className="px-4 pt-1 pb-4 [overflow-wrap:anywhere]">{children}</div>
    </details>
  );
}

const ALERT_ICON = { neutral: Info, brand: Info, info: Info, ok: CheckCircle2, warn: AlertTriangle, bad: CircleAlert };
/** A message on the page. Problems are announced right away, the rest when the screen reader is done talking. */
export function Alert({ tone = "info", onClose, children, className, ref }: { tone?: Tone; /** Puts a cross at the end. */ onClose?: () => void; children: ReactNode; className?: string; ref?: Ref<HTMLDivElement> }) {
  const { t } = useTranslation();
  const Icon = ALERT_ICON[tone];
  return (
    <div ref={ref} role={tone === "bad" ? "alert" : "status"} className={cx("flex items-start gap-2.5 rounded-md px-3.5 py-3 forced-colors:border", TONES[tone], className)}>
      <Icon className="mt-0.5 size-[18px] shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label={t("common.close")} className="-my-2.5 -mr-2.5 grid size-11 shrink-0 place-items-center rounded-md hover:bg-surface/50">
          <X className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Appears only when loading takes long enough to notice. */
export function Loading() {
  const { t } = useTranslation();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 250);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p role="status" className="flex min-h-40 items-center justify-center gap-2.5 text-muted">
      {late && (
        <>
          <Loader2 className="size-5 animate-spin" aria-hidden /> {t("common.loading")}
        </>
      )}
    </p>
  );
}

/** Takes the place of something that could not be loaded. The button is busy for as long as `onRetry` takes. */
export function LoadFailed({ onRetry }: { onRetry: () => unknown }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await onRetry();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="alert" className="flex min-h-40 flex-col items-center justify-center gap-3 p-6 text-center">
      <p>{t("errors.load")}</p>
      <Button variant="secondary" loading={busy} onClick={() => void retry()}>
        {t("common.retry")}
      </Button>
    </div>
  );
}

export const Mono = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cx("font-mono text-xs", className)}>{children}</span>;

/** Whether it worked. Without https there is no clipboard, but a browser still does what Ctrl+C does. If not, the text is selected for that. */
export async function copyText(value: string, text: Element) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    getSelection()!.selectAllChildren(text);
    // What is on the page can be different, such as an address without its https://.
    const give = (e: ClipboardEvent) => {
      e.clipboardData!.setData("text/plain", value);
      e.preventDefault();
    };
    document.addEventListener("copy", give);
    const worked = document.execCommand("copy");
    document.removeEventListener("copy", give);
    return worked;
  }
}

/** Something to use elsewhere, such as commands: one on each line, with an indent where a long one goes on. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const copy = async (text: Element) => {
    if (!(await copyText(value, text))) return;
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <div className="flow-root rounded-md bg-surface-2 py-0.5 pr-0.5 pl-3">
      <IconButton label={done ? t("common.copied") : `${t("common.copy")}: ${label}`} onClick={(e) => void copy(e.currentTarget.nextElementSibling!)} className="float-right">
        {done ? <Check className="size-4 text-ok" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </IconButton>
      <Mono className="block space-y-1 py-3.5 [overflow-wrap:anywhere]">
        {value.split("\n").map((line) => (
          <span key={line} className="block pl-4 -indent-4 *:indent-0 *:not-first:inline-block">
            {/* Word by word, or a line also ends after the hyphen of "-Name". */}
            {line.split(" ").flatMap((word, i) => [" ", <span key={i}>{word}</span>])}
          </span>
        ))}
      </Mono>
    </div>
  );
}
