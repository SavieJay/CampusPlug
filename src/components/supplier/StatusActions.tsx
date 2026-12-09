"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card } from "../ui";
import { api } from "./api";

type Status = "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "PAUSED";

const STATUS_TEXT: Record<Status, string> = {
  DRAFT: "Draft: only you can see it.",
  PENDING_REVIEW: "In review: we're checking this listing against our prohibited-items rules. It goes live once approved.",
  ACTIVE: "Live: resellers can add it to their stores.",
  PAUSED: "Paused: hidden from resellers and buyers until you make it live again.",
};

export function StatusActions({ productId, status }: { productId: string; status: Status }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function act(action: "publish" | "pause" | "remove") {
    setBusy(true);
    setError(null);
    const res = await api<{ status: string }>(`/api/supplier/products/${productId}/status`, { method: "POST", json: { action } });
    if (!res.ok) {
      setError(res.error.message);
      setBusy(false);
      return;
    }
    if (action === "remove") {
      router.push("/supplier?notice=removed");
      return;
    }
    const notice = res.data.status === "PENDING_REVIEW" ? "in_review" : action === "pause" ? "paused" : "published";
    router.replace(`/supplier/products/${productId}?notice=${notice}`);
    router.refresh();
    setBusy(false);
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Status</h2>
      <p className="text-sm text-stone-700">{STATUS_TEXT[status]}</p>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex flex-col gap-2">
        {(status === "DRAFT" || status === "PAUSED") && (
          <Button type="button" disabled={busy} onClick={() => void act("publish")}>
            {status === "DRAFT" ? "Publish product" : "Make it live again"}
          </Button>
        )}
        {status === "ACTIVE" && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void act("pause")}>
            Pause product
          </Button>
        )}
        {!confirmDelete ? (
          <Button type="button" variant="ghost" className="text-red-700" disabled={busy} onClick={() => setConfirmDelete(true)}>
            Delete product
          </Button>
        ) : (
          <div className="space-y-2 rounded-xl bg-red-50 p-3 ring-1 ring-red-200">
            <p className="text-sm text-red-900">Delete this product for good? Resellers will lose it from their stores. Past orders are kept.</p>
            <div className="flex gap-2">
              <Button type="button" variant="danger" disabled={busy} onClick={() => void act("remove")}>
                Yes, delete
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
