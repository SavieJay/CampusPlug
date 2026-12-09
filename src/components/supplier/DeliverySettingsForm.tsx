"use client";

import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useState } from "react";
import { Alert, Button, Card, Field, Input, Select } from "../ui";
import { api } from "./api";

type Campus = { id: string; shortName: string; name: string };
type HomeRow = { method: "PICKUP_POINT" | "CAMPUS_DELIVERY"; fee: string; isActive: boolean; note: string };
type OtherRow = { key: string; campusId: string; fee: string; note: string };

let seq = 0;

export function DeliverySettingsForm({
  home,
  campuses,
  initialHome,
  initialOther,
}: {
  home: Campus;
  campuses: Campus[];
  initialHome: HomeRow[];
  initialOther: { campusId: string; fee: string; note: string }[];
}) {
  const router = useRouter();
  const ids = useId();
  const [homeRows, setHomeRows] = useState(initialHome);
  const [other, setOther] = useState<OtherRow[]>(initialOther.map((r) => ({ ...r, key: `o${++seq}` })));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // The page stays mounted (hidden) after navigating away; don't show a stale "saved" message on return.
  useLayoutEffect(() => () => setMessage(null), []);

  const rates = () => [
    ...homeRows.map((r) => ({ campusId: home.id, method: r.method, fee: r.fee, isActive: r.isActive, note: r.note })),
    ...other.map((r) => ({ campusId: r.campusId, method: "SUPPLIER_ARRANGED" as const, fee: r.fee, isActive: true, note: r.note })),
  ];

  async function save() {
    setBusy(true);
    setErrors({});
    setMessage(null);
    if (other.some((r) => !r.campusId)) {
      setMessage({ tone: "error", text: "Choose a campus for each delivery you arrange, or remove the empty row." });
      setBusy(false);
      return;
    }
    const res = await api("/api/supplier/delivery-rates", { method: "PUT", json: { rates: rates() } });
    if (res.ok) {
      setMessage({ tone: "success", text: "Delivery settings saved." });
      router.refresh();
    } else {
      const fields = res.error.details?.fields ?? {};
      setErrors(fields);
      setMessage({ tone: "error", text: Object.keys(fields).length ? "Please check the highlighted fees." : res.error.message });
    }
    setBusy(false);
  }

  const err = (i: number, f: string) => errors[`rates.${i}.${f}`];
  const label = { PICKUP_POINT: "Drop-off at a campus pickup point", CAMPUS_DELIVERY: "Delivery to the buyer's hostel or department" };

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Card className="space-y-4">
        <div>
          <h2 className="font-bold">On {home.shortName}</h2>
          <p className="text-sm text-stone-600">You or a runner you choose deliver. Buyers pay the fee at checkout and you get it with your price.</p>
        </div>
        {homeRows.map((r, i) => (
          <div key={r.method} className="space-y-3 rounded-xl p-3 ring-1 ring-stone-200">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1 size-5 accent-brand-600"
                checked={r.isActive}
                onChange={(e) => setHomeRows((prev) => prev.map((x, j) => (j === i ? { ...x, isActive: e.target.checked } : x)))}
              />
              <span className="font-semibold">{label[r.method]}</span>
            </label>
            {r.isActive && (
              <div className="grid grid-cols-[7rem_1fr] gap-2">
                <Field label="Fee (₦)" htmlFor={`${ids}-h${i}-fee`} error={err(i, "fee")}>
                  <Input
                    id={`${ids}-h${i}-fee`}
                    inputMode="decimal"
                    value={r.fee}
                    aria-invalid={!!err(i, "fee")}
                    onChange={(e) => setHomeRows((prev) => prev.map((x, j) => (j === i ? { ...x, fee: e.target.value } : x)))}
                  />
                </Field>
                <Field label="Note (optional)" htmlFor={`${ids}-h${i}-note`}>
                  <Input
                    id={`${ids}-h${i}-note`}
                    value={r.note}
                    maxLength={120}
                    placeholder={r.method === "PICKUP_POINT" ? "e.g. After 4pm" : "e.g. Same day"}
                    onChange={(e) => setHomeRows((prev) => prev.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))}
                  />
                </Field>
              </div>
            )}
          </div>
        ))}
      </Card>

      <Card className="space-y-4">
        <div>
          <h2 className="font-bold">Other campuses and off campus</h2>
          <p className="text-sm text-stone-600">Delivery you arrange yourself, e.g. a dispatch rider. You add a tracking note to each order.</p>
        </div>
        {other.map((r, k) => {
          const i = homeRows.length + k;
          return (
            <div key={r.key} className="space-y-3 rounded-xl p-3 ring-1 ring-stone-200">
              <Field label="Campus" htmlFor={`${ids}-${r.key}-campus`} error={err(i, "campusId")}>
                <Select id={`${ids}-${r.key}-campus`} value={r.campusId} onChange={(e) => setOther((prev) => prev.map((x) => (x.key === r.key ? { ...x, campusId: e.target.value } : x)))}>
                  <option value="">Choose a campus</option>
                  {campuses.map((c) => (
                    <option key={c.id} value={c.id} disabled={c.id !== r.campusId && other.some((o) => o.campusId === c.id)}>
                      {c.id === home.id ? `${c.shortName} (off campus)` : `${c.shortName} · ${c.name}`}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid grid-cols-[7rem_1fr] gap-2">
                <Field label="Fee (₦)" htmlFor={`${ids}-${r.key}-fee`} error={err(i, "fee")}>
                  <Input id={`${ids}-${r.key}-fee`} inputMode="decimal" value={r.fee} aria-invalid={!!err(i, "fee")} onChange={(e) => setOther((prev) => prev.map((x) => (x.key === r.key ? { ...x, fee: e.target.value } : x)))} />
                </Field>
                <Field label="Note (optional)" htmlFor={`${ids}-${r.key}-note`}>
                  <Input id={`${ids}-${r.key}-note`} value={r.note} maxLength={120} placeholder="e.g. Rider, 1–2 days" onChange={(e) => setOther((prev) => prev.map((x) => (x.key === r.key ? { ...x, note: e.target.value } : x)))} />
                </Field>
              </div>
              <button type="button" className="text-sm font-semibold text-red-700" onClick={() => setOther((prev) => prev.filter((x) => x.key !== r.key))}>
                Remove
              </button>
            </div>
          );
        })}
        <Button type="button" variant="secondary" block onClick={() => setOther((prev) => [...prev, { key: `o${++seq}`, campusId: "", fee: "", note: "" }])}>
          Add a campus
        </Button>
      </Card>

      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="submit" block disabled={busy}>
        {busy ? "Saving…" : "Save delivery settings"}
      </Button>
    </form>
  );
}
