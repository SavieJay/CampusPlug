"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Card } from "../ui";

/** "I got my order": the buyer's confirmation, which completes the order and pays the seller. */
export function ConfirmReceived({ token, delivered }: { token: string; delivered: boolean }) {
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    const res = await api(`/api/orders/${token}/confirm`, { method: "POST" });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      router.refresh();
      return;
    }
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Got your order?</h2>
      <p className="text-sm text-stone-700">
        {delivered
          ? "The seller says it was delivered. Confirm once you have it and everything is right."
          : "If you already have it, confirm here. Only do this once you have your order."}
      </p>
      {error && <Alert tone="error">{error}</Alert>}
      {!sure ? (
        <Button type="button" block onClick={() => setSure(true)}>
          I got my order
        </Button>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold">This releases your payment to the seller. Is everything right?</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setSure(false)}>
              Not yet
            </Button>
            <Button type="button" className="flex-1" disabled={busy} onClick={() => void confirm()}>
              {busy ? "Please wait…" : "Yes, I have it"}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
