"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { translator, type Locale } from "@/lib/i18n";
import { api } from "../api";
import { Alert, Button, Card, Field, Select } from "../ui";

const REASONS = ["NOT_DELIVERED", "WRONG_ITEM", "DAMAGED", "NOT_AS_DESCRIBED", "OTHER"] as const;

/** "Something's wrong": the buyer reports a problem with a delivered order, which holds the money (D59). */
export function ReportProblem({ token, until, locale = "en" }: { token: string; until: string; locale?: Locale }) {
  const t = translator(locale);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    const res = await api(`/api/orders/${token}/dispute`, { method: "POST", json: { reason, details } });
    setBusy(false);
    if (!res.ok) {
      setFields(res.error.details?.fields ?? {});
      setError(res.error.details?.fields ? null : res.error.message);
      router.refresh();
      return;
    }
    router.refresh();
  }

  if (!open) {
    return (
      <Card className="space-y-2">
        <h2 className="font-bold">{t("dispute.somethingWrong")}</h2>
        <p className="text-sm text-stone-700">{t("dispute.intro", { until })}</p>
        <Button type="button" variant="secondary" block onClick={() => setOpen(true)}>
          {t("dispute.report")}
        </Button>
      </Card>
    );
  }
  return (
    <Card>
      <form className="space-y-3" onSubmit={(e) => void submit(e)}>
        <h2 className="font-bold">{t("dispute.report")}</h2>
        <Field label={t("dispute.whatWrong")} htmlFor="dispute-reason" error={fields.reason}>
          <Select id="dispute-reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={fields.reason ? true : undefined}>
            <option value="">{t("dispute.chooseOne")}</option>
            {REASONS.map((v) => (
              <option key={v} value={v}>
                {t(`dispute.reason.${v}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("dispute.details")} htmlFor="dispute-details" error={fields.details} hint={t("dispute.detailsHint")}>
          <textarea
            id="dispute-details"
            rows={4}
            maxLength={1000}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            aria-invalid={fields.details ? true : undefined}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </Field>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
            {t("dispute.cancel")}
          </Button>
          <Button type="submit" className="flex-1" disabled={busy || !reason || details.trim().length < 10}>
            {busy ? t("dispute.sending") : t("dispute.send")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** "It's sorted": the buyer takes their report back, which completes the order and pays the seller. */
export function WithdrawProblem({ token, locale = "en" }: { token: string; locale?: Locale }) {
  const t = translator(locale);
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function withdraw() {
    setBusy(true);
    setError(null);
    const res = await api(`/api/orders/${token}/dispute`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) setError(res.error.message);
    router.refresh();
  }

  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      {!sure ? (
        <Button type="button" variant="ghost" block onClick={() => setSure(true)}>
          {t("dispute.withdraw")}
        </Button>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("dispute.withdrawSure")}</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setSure(false)}>
              {t("dispute.no")}
            </Button>
            <Button type="button" className="flex-1" disabled={busy} onClick={() => void withdraw()}>
              {busy ? t("dispute.wait") : t("dispute.yesClose")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
