"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { api } from "../api";
import { Alert, Button, cx, Field, Input, Select } from "../ui";

export type FieldSpec = {
  name: string;
  label: string;
  type?: "text" | "textarea" | "select" | "checkbox" | "date";
  options?: readonly (readonly [string, string])[];
  hint?: string;
  initial?: string | boolean;
  inputMode?: "numeric" | "decimal" | "text";
  placeholder?: string;
};

export type ActionSpec = {
  label: string;
  /** Sent with the field values, e.g. { decision: "approve" }. */
  json?: Record<string, unknown>;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  /** Asks "are you sure?" with this text before sending. */
  confirm?: string;
};

/**
 * One admin action: some fields and one or more buttons, sent as JSON to an admin API, then the page
 * refreshes. Field errors from the API show under their fields.
 */
export function AdminForm({
  endpoint,
  method = "POST",
  fields = [],
  actions,
  done = "Saved.",
  reset = false,
  className,
}: {
  endpoint: string;
  method?: "POST" | "PUT";
  fields?: FieldSpec[];
  actions: ActionSpec[];
  done?: string;
  reset?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const uid = useId();
  const initial = () => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? (f.type === "checkbox" ? false : "")]));
  const [values, setValues] = useState<Record<string, string | boolean>>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [ok, setOk] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);

  async function run(i: number) {
    const action = actions[i]!;
    if (action.confirm && confirming !== i) return setConfirming(i);
    setConfirming(null);
    setBusy(true);
    setError(null);
    setErrors({});
    setOk(null);
    const res = await api<{ outcome?: string }>(endpoint, { method, json: { ...values, ...action.json } });
    setBusy(false);
    if (!res.ok) {
      setErrors(res.error.details?.fields ?? {});
      setError(res.error.details?.fields && Object.keys(res.error.details.fields).some((k) => fields.some((f) => f.name === k)) ? null : res.error.message);
      return;
    }
    setOk(res.data.outcome ? `${done} (${res.data.outcome})` : done);
    if (reset) setValues(initial());
    router.refresh();
  }

  const set = (name: string, v: string | boolean) => setValues((prev) => ({ ...prev, [name]: v }));

  return (
    <form className={cx("space-y-3", className)} onSubmit={(e) => e.preventDefault()}>
      {fields.map((f) => {
        const id = `${uid}-${f.name}`;
        if (f.type === "checkbox") {
          return (
            <label key={f.name} className="flex items-center gap-2 text-[15px]">
              <input id={id} type="checkbox" className="size-5 accent-brand-600" checked={Boolean(values[f.name])} onChange={(e) => set(f.name, e.target.checked)} />
              {f.label}
            </label>
          );
        }
        return (
          <Field key={f.name} label={f.label} htmlFor={id} hint={f.hint} error={errors[f.name]}>
            {f.type === "textarea" ? (
              <textarea
                id={id}
                rows={2}
                value={String(values[f.name] ?? "")}
                onChange={(e) => set(f.name, e.target.value)}
                placeholder={f.placeholder}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
              />
            ) : f.type === "select" ? (
              <Select id={id} value={String(values[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value)}>
                <option value="">Choose…</option>
                {f.options?.map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                id={id}
                type={f.type === "date" ? "date" : "text"}
                inputMode={f.inputMode}
                value={String(values[f.name] ?? "")}
                placeholder={f.placeholder}
                onChange={(e) => set(f.name, e.target.value)}
              />
            )}
          </Field>
        );
      })}
      {error && <Alert tone="error">{error}</Alert>}
      {ok && <Alert tone="success">{ok}</Alert>}
      {confirming !== null && <p className="text-sm font-semibold text-red-800">{actions[confirming]!.confirm} Tap again to confirm.</p>}
      <div className="flex flex-wrap gap-2">
        {actions.map((a, i) => (
          <Button key={a.label} type="button" variant={a.variant ?? (i === 0 ? "primary" : "secondary")} disabled={busy} onClick={() => void run(i)}>
            {confirming === i ? `Yes: ${a.label}` : a.label}
          </Button>
        ))}
      </div>
    </form>
  );
}
