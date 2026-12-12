"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Button } from "../ui";

/** Move up / move down / remove for one product on the "My store" list. */
export function StoreItemControls({ itemId, title, first, last }: { itemId: string; title: string; first: boolean; last: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(request: Promise<{ ok: boolean; error?: { message: string } }>) {
    setBusy(true);
    setError(null);
    const res = await request;
    setBusy(false);
    if (!res.ok) {
      setError(res.error?.message ?? "Something went wrong. Please try again.");
      return;
    }
    setConfirm(false);
    router.refresh();
  }

  const move = (direction: "up" | "down") => run(api(`/api/reseller/store/items/${itemId}/move`, { method: "POST", json: { direction } }));

  if (confirm) {
    return (
      <div className="space-y-2 rounded-xl bg-red-50 p-3 ring-1 ring-red-200">
        <p className="text-sm text-red-900">Remove {title} from your store?</p>
        <div className="flex gap-2">
          <Button type="button" variant="danger" disabled={busy} onClick={() => void run(api(`/api/reseller/store/items/${itemId}`, { method: "DELETE" }))}>
            Yes, remove
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button type="button" variant="ghost" className="min-h-9 px-2 text-sm" disabled={busy || first} onClick={() => void move("up")} aria-label={`Move ${title} up`}>
        ↑ Up
      </Button>
      <Button type="button" variant="ghost" className="min-h-9 px-2 text-sm" disabled={busy || last} onClick={() => void move("down")} aria-label={`Move ${title} down`}>
        ↓ Down
      </Button>
      <Button type="button" variant="ghost" className="min-h-9 px-2 text-sm text-red-700" disabled={busy} onClick={() => setConfirm(true)} aria-label={`Remove ${title}`}>
        Remove
      </Button>
      {error && (
        <p role="alert" className="w-full text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
