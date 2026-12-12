"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Card, Field, Input, Select } from "../ui";

type Values = { name: string; tagline: string; campusId: string; isPaused: boolean; pauseMessage: string };

export function StoreSettingsForm({ initial, campuses, storeUrl }: { initial: Values; campuses: { id: string; label: string }[]; storeUrl: string }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((v) => ({ ...v, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    setErrors({});
    const res = await api("/api/reseller/store", { method: "PATCH", json: values });
    setBusy(false);
    if (!res.ok) {
      setErrors(res.error.details?.fields ?? {});
      setMessage({ tone: "error", text: res.error.message });
      return;
    }
    setMessage({ tone: "success", text: "Store settings saved." });
    router.refresh();
  }

  const err = (k: keyof Values) => (errors[k] ? { "aria-invalid": true, "aria-describedby": `${k}-error` } : {});

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Card className="space-y-4">
        <Field label="Store name" htmlFor="name" error={errors.name}>
          <Input id="name" value={values.name} maxLength={60} onChange={(e) => set("name", e.target.value)} {...err("name")} />
        </Field>
        <Field label="Tagline (optional)" htmlFor="tagline" hint="One line buyers see under your store name" error={errors.tagline}>
          <Input id="tagline" value={values.tagline} maxLength={120} onChange={(e) => set("tagline", e.target.value)} {...err("tagline")} />
        </Field>
        <Field label="Your campus" htmlFor="campusId" hint="Where your buyers are. The catalogue shows products delivered here first." error={errors.campusId}>
          <Select id="campusId" value={values.campusId} onChange={(e) => set("campusId", e.target.value)} {...err("campusId")}>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-stone-800">Store link</p>
          <p className="break-all text-sm text-stone-600">{storeUrl.replace(/^https?:\/\//, "")}</p>
          <p className="text-sm text-stone-500">Your link can&apos;t change, so links you&apos;ve already shared keep working.</p>
        </div>
      </Card>

      <Card className="space-y-3">
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 size-5 accent-brand-600" checked={values.isPaused} onChange={(e) => set("isPaused", e.target.checked)} />
          <span>
            <span className="block font-semibold">Pause my store</span>
            <span className="block text-sm text-stone-600">Buyers can still see your store but can&apos;t order until you turn this off.</span>
          </span>
        </label>
        {values.isPaused && (
          <Field label="Message for buyers (optional)" htmlFor="pauseMessage" hint="e.g. Back after exams on Monday" error={errors.pauseMessage}>
            <Input id="pauseMessage" value={values.pauseMessage} maxLength={140} onChange={(e) => set("pauseMessage", e.target.value)} {...err("pauseMessage")} />
          </Field>
        )}
      </Card>

      <Button type="submit" block disabled={busy}>
        {busy ? "Saving…" : "Save settings"}
      </Button>
    </form>
  );
}
