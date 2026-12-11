"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { api } from "../api";
import { Button, Field, Input } from "../ui";

/**
 * "Enter the buyer's code": the handover. Used by the supplier (on their order page) and by runners.
 * A right code completes the order and pays everyone; wrong ones are counted (5 at most).
 */
export function DeliveryCodeForm({ url, triesLeft }: { url: string; triesLeft: number }) {
  const router = useRouter();
  const id = useId();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await api(url, { method: "POST", json: url.includes("/runner/") ? { code } : { action: "deliver_with_code", code } });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.details?.fields?.code ?? res.error.message);
      router.refresh();
      return;
    }
    setCode("");
    router.refresh();
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <Field
        label="Buyer's delivery code"
        htmlFor={`${id}-code`}
        error={error ?? undefined}
        hint={`Ask the buyer for the 6-digit code we texted them. ${triesLeft} ${triesLeft === 1 ? "try" : "tries"} left.`}
      >
        <Input
          id={`${id}-code`}
          name="code"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9 ]*"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-invalid={error ? true : undefined}
          className="font-mono text-lg tracking-widest"
        />
      </Field>
      <Button type="submit" block disabled={busy || code.replace(/\D/g, "").length !== 6}>
        {busy ? "Checking…" : "Complete handover"}
      </Button>
    </form>
  );
}
