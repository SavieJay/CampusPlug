"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { translator, type Locale } from "@/lib/i18n";
import { api } from "../api";
import { Alert, Button, Card } from "../ui";

/** "I got my order": the buyer's confirmation, which completes the order and pays the seller. */
export function ConfirmReceived({ token, delivered, locale = "en" }: { token: string; delivered: boolean; locale?: Locale }) {
  const t = translator(locale);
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
      <h2 className="font-bold">{t("order.confirm.title")}</h2>
      <p className="text-sm text-stone-700">
        {delivered ? t("order.confirm.delivered") : t("order.confirm.early")}
      </p>
      {error && <Alert tone="error">{error}</Alert>}
      {!sure ? (
        <Button type="button" block onClick={() => setSure(true)}>
          {t("order.confirm.button")}
        </Button>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("order.confirm.sure")}</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setSure(false)}>
              {t("order.confirm.notYet")}
            </Button>
            <Button type="button" className="flex-1" disabled={busy} onClick={() => void confirm()}>
              {busy ? t("order.confirm.wait") : t("order.confirm.yes")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
