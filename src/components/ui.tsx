import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger" | "whatsapp";

const variants: Record<Variant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800 disabled:bg-brand-600/50",
  secondary: "bg-white text-stone-900 ring-1 ring-stone-300 hover:bg-stone-100 disabled:text-stone-400",
  ghost: "text-brand-700 hover:bg-brand-50 disabled:text-stone-400",
  danger: "bg-red-700 text-white hover:bg-red-800 disabled:bg-red-700/50",
  whatsapp: "bg-[#187a42] text-white hover:bg-[#146a39]",
};

const base =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition-colors disabled:cursor-not-allowed";

export function Button({ variant = "primary", block, className, ...props }: ComponentProps<"button"> & { variant?: Variant; block?: boolean }) {
  return <button className={cx(base, variants[variant], block && "w-full", className)} {...props} />;
}

export function LinkButton({
  variant = "primary",
  block,
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant; block?: boolean }) {
  return <Link className={cx(base, variants[variant], block && "w-full", className)} {...props} />;
}

/**
 * A white, padded, ringed panel. A background, padding or ring colour in `className` replaces the
 * default one: both classes in one attribute would leave the winner to the stylesheet's order.
 */
export function Card({ className = "", ...props }: ComponentProps<"div">) {
  const overrides = (pattern: RegExp) => className.split(/\s+/).some((c) => pattern.test(c));
  return (
    <div
      className={cx(
        "rounded-2xl shadow-sm ring-1",
        !overrides(/^bg-/) && "bg-white",
        !overrides(/^p-/) && "p-4",
        !overrides(/^ring-(?!\d+$)/) && "ring-stone-200",
        className,
      )}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-stone-800">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="text-sm text-stone-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const inputBase =
  "block w-full min-h-11 rounded-xl border-0 bg-white px-3 text-base text-stone-900 ring-1 ring-stone-300 placeholder:text-stone-400 focus:ring-2 focus:ring-brand-500 focus:outline-none aria-[invalid=true]:ring-red-600";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cx(inputBase, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cx(inputBase, "py-2", className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cx(inputBase, "pr-8", className)} {...props} />;
}

export function Alert({ tone = "info", children, className }: { tone?: "info" | "warning" | "error" | "success"; children: ReactNode; className?: string }) {
  const tones = {
    info: "bg-sky-50 text-sky-900 ring-sky-200",
    warning: "bg-accent-100 text-accent-700 ring-accent-400/40",
    error: "bg-red-50 text-red-800 ring-red-200",
    success: "bg-brand-50 text-brand-800 ring-brand-200",
  };
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cx("rounded-xl p-3 text-sm ring-1", tones[tone], className)}>
      {children}
    </div>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "brand" | "accent" }) {
  const tones = {
    neutral: "bg-stone-100 text-stone-700",
    brand: "bg-brand-100 text-brand-800",
    accent: "bg-accent-100 text-accent-700",
  };
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", tones[tone])}>{children}</span>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse rounded-xl bg-stone-200", className)} />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
      <Skeleton className="h-40" />
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Card className="p-3">
      <p className="text-xs font-medium text-stone-500">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums text-stone-900">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-stone-500">{hint}</p> : null}
    </Card>
  );
}

export function PageTitle({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900">{title}</h1>
        {subtitle ? <p className="mt-1 text-[15px] text-stone-600">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export { cx };
