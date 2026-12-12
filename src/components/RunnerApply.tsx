"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "./api";
import { Alert, Button, Card } from "./ui";

/** "Deliver on my campus": asks an admin to make this user a runner (D54, D66). */
export function RunnerApply({ pending }: { pending: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply() {
    setBusy(true);
    setError(null);
    const res = await api("/api/runner/apply", { method: "POST" });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    router.refresh();
  }

  return (
    <Card className="h-full space-y-2">
      <p className="font-semibold text-stone-900">Deliver on your campus</p>
      {pending ? (
        <p className="text-sm text-stone-600">Thanks for applying. We&apos;ll text you once you&apos;re approved as a runner.</p>
      ) : (
        <>
          <p className="text-sm text-stone-600">Suppliers pay runners to carry orders to buyers. Apply and we&apos;ll check your details.</p>
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="button" variant="secondary" block disabled={busy} onClick={() => void apply()}>
            {busy ? "Please wait…" : "Apply to be a runner"}
          </Button>
        </>
      )}
    </Card>
  );
}
