"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Field } from "../ui";

/** The supplier's side of a reported problem; they can change it until CampusPlug decides. */
export function DisputeReply({ orderId, current }: { orderId: string; current: string | null }) {
  const router = useRouter();
  const [text, setText] = useState(current ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await api(`/api/supplier/orders/${orderId}/dispute`, { method: "POST", json: { response: text } });
    setBusy(false);
    if (!res.ok) return setError(res.error.details?.fields?.response ?? res.error.message);
    setSaved(true);
    router.refresh();
  }

  return (
    <form className="space-y-2" onSubmit={(e) => void submit(e)}>
      <Field label="Your side" htmlFor="dispute-reply" hint="What happened at handover? Anything that helps us decide.">
        <textarea
          id="dispute-reply"
          rows={3}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
        />
      </Field>
      {error && <Alert tone="error">{error}</Alert>}
      {saved && <Alert tone="success">Sent. We&apos;ll text you when it&apos;s decided.</Alert>}
      <Button type="submit" block disabled={busy || text.trim().length < 5}>
        {busy ? "Sending…" : current ? "Update my reply" : "Send my reply"}
      </Button>
    </form>
  );
}
