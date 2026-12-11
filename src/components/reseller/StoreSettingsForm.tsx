"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Field, Input } from "../ui";

export function StoreSettingsForm({ initial, host }: { initial: { name: string; tagline: string; slug: string }; host: string }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const slugChanged = v.slug.trim().toLowerCase() !== initial.slug;

  async function save() {
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const res = await fetch("/api/reseller/store", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        setMessage({ tone: "success", text: "Store details saved." });
        router.refresh();
      } else {
        setErrors(body?.error?.details?.fields ?? {});
        setMessage({ tone: "error", text: body?.error?.message ?? "Couldn't save. Try again." });
      }
    } catch {
      setMessage({ tone: "error", text: "You seem to be offline. Check your connection and try again." });
    }
    setBusy(false);
  }

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="Store name" htmlFor="store-name" error={errors.name}>
        <Input id="store-name" value={v.name} maxLength={40} onChange={(e) => setV({ ...v, name: e.target.value })} aria-invalid={!!errors.name} />
      </Field>
      <Field label="Tagline (optional)" htmlFor="store-tagline" error={errors.tagline}>
        <Input id="store-tagline" value={v.tagline} maxLength={80} placeholder="e.g. Snacks delivered to Moremi Hall" onChange={(e) => setV({ ...v, tagline: e.target.value })} />
      </Field>
      <Field label="Store link" htmlFor="store-slug" error={errors.slug} hint={`${host}/s/${v.slug.trim().toLowerCase() || "your-store"}`}>
        <Input id="store-slug" value={v.slug} maxLength={30} autoCapitalize="none" autoCorrect="off" onChange={(e) => setV({ ...v, slug: e.target.value })} aria-invalid={!!errors.slug} />
      </Field>
      {slugChanged && <Alert tone="warning">Links you&apos;ve already shared with the old address will stop working.</Alert>}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="submit" block disabled={busy}>
        {busy ? "Saving…" : "Save store details"}
      </Button>
    </form>
  );
}
