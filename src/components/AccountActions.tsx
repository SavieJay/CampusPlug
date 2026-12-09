"use client";

import { useState } from "react";
import { Alert, Button, Field, Input } from "./ui";

export function SignOutButton({ label }: { label: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      variant="secondary"
      block
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
        try {
          navigator.serviceWorker?.controller?.postMessage("clear-pages");
        } catch {}
        // Full reload on purpose: drops the client router cache so no signed-in pages linger.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/");
      }}
    >
      {label}
    </Button>
  );
}

export function DeleteAccountForm({ confirmLabel, buttonLabel }: { confirmLabel: string; buttonLabel: string }) {
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          const res = await fetch("/api/account", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirm }),
          });
          const json = await res.json().catch(() => ({}));
          if (res.ok && json.ok) {
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.assign("/?deleted=1");
            return;
          }
          setError(json.error?.message ?? "Could not delete your account. Please try again.");
        } catch {
          setError("You're offline. Check your data connection and try again.");
        }
        setBusy(false);
      }}
    >
      {error && <Alert tone="error">{error}</Alert>}
      <Field label={confirmLabel} htmlFor="confirm-delete">
        <Input id="confirm-delete" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      <Button type="submit" variant="danger" block disabled={busy || confirm.trim().toUpperCase() !== "DELETE"}>
        {buttonLabel}
      </Button>
    </form>
  );
}
