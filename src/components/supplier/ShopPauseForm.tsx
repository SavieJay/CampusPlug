"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Card, Field, Input } from "../ui";

/** Holiday mode for the whole shop (D64): nothing can be ordered until it's switched back on (or the date comes). */
export function ShopPauseForm({ isPaused, pauseMessage, reopenOn }: { isPaused: boolean; pauseMessage: string | null; reopenOn: string | null }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState(pauseMessage ?? "");
  const [until, setUntil] = useState(reopenOn ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(paused: boolean) {
    setBusy(true);
    setError(null);
    const res = await api("/api/supplier/shop", { method: "PATCH", json: { isPaused: paused, pauseMessage: paused ? message : undefined, reopenOn: paused ? until : undefined } });
    setBusy(false);
    if (!res.ok) return setError(res.error.details?.fields?.reopenOn ?? res.error.message);
    setEditing(false);
    router.refresh();
  }

  if (isPaused) {
    return (
      <Card className="space-y-2">
        <h2 className="font-bold">Your shop is paused</h2>
        <p className="text-sm text-stone-700">
          Nobody can order your products{reopenOn ? ` until ${reopenOn}` : ""}. Orders you already have carry on as normal.
        </p>
        {error && <Alert tone="error">{error}</Alert>}
        <Button type="button" block disabled={busy} onClick={() => void save(false)}>
          {busy ? "Please wait…" : "Open my shop again"}
        </Button>
      </Card>
    );
  }
  if (!editing) {
    return (
      <Button type="button" variant="secondary" block onClick={() => setEditing(true)}>
        Pause my shop (away or out of stock)
      </Button>
    );
  }
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Pause my shop</h2>
      <p className="text-sm text-stone-700">Your products stop being sold in every store until you open again. Orders you already have carry on.</p>
      <Field label="Open again on (optional)" htmlFor="pause-until" hint="Leave empty to open again yourself.">
        <Input id="pause-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
      </Field>
      <Field label="Note for yourself (optional)" htmlFor="pause-message">
        <Input id="pause-message" maxLength={140} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Exams, back in 2 weeks" />
      </Field>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setEditing(false)}>
          Cancel
        </Button>
        <Button type="button" className="flex-1" disabled={busy} onClick={() => void save(true)}>
          {busy ? "Please wait…" : "Pause shop"}
        </Button>
      </div>
    </Card>
  );
}
