"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatNaira, type Kobo } from "@/lib/money";
import { formatNgPhone, normalizeNgPhone } from "@/lib/phone";
import { api } from "../api";
import { Alert, Button, Card, Field, Input, Select, cx } from "../ui";

type Method = "PICKUP_POINT" | "CAMPUS_DELIVERY" | "SUPPLIER_ARRANGED";

export type CheckoutProps = {
  storeSlug: string;
  itemCode: string;
  title: string;
  image: string | null;
  options: { id: string; label: string; priceKobo: Kobo; maxQuantity: number }[];
  campuses: {
    id: string;
    shortName: string;
    name: string;
    methods: { method: Method; feeKobo: Kobo; note: string | null }[];
    pickupPoints: { id: string; name: string; description: string | null }[];
    hostels: { id: string; name: string }[];
  }[];
  payOnDelivery: { offered: boolean; maxOrderKobo: Kobo };
  paymentMinutes: number;
  initial: { optionId: string | null; quantity: number; name: string; phone: string };
  /** The signed-in user's number: no code needed when ordering with it. */
  signedInPhone: string | null;
};

const METHOD_LABEL: Record<Method, string> = {
  PICKUP_POINT: "Pick it up at a pickup point",
  CAMPUS_DELIVERY: "Delivered to my hostel or department",
  SUPPLIER_ARRANGED: "Sent to another campus or address",
};

/**
 * Checkout on one page: option and quantity, where it goes, who you are, how you pay. The phone is
 * confirmed with a 6-digit code (skipped when signed in with that number). Totals are a preview; the
 * server recomputes every price.
 */
export function CheckoutForm(props: CheckoutProps) {
  const router = useRouter();
  const { options, campuses } = props;
  const [optionId, setOptionId] = useState(props.initial.optionId ?? options.find((o) => o.maxQuantity > 0)?.id ?? "");
  const [quantity, setQuantity] = useState(props.initial.quantity);
  const [campusId, setCampusId] = useState(campuses[0]?.id ?? "");
  const campus = campuses.find((c) => c.id === campusId);
  const [method, setMethod] = useState<Method | "">(campus?.methods[0]?.method ?? "");
  const [pickupPointId, setPickupPointId] = useState("");
  const [hostelId, setHostelId] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");
  const [buyerName, setBuyerName] = useState(props.initial.name);
  const [buyerPhone, setBuyerPhone] = useState(props.initial.phone);
  const [paymentMethod, setPaymentMethod] = useState<"BANK_TRANSFER" | "PAY_ON_DELIVERY">("BANK_TRANSFER");
  const [otpCode, setOtpCode] = useState("");
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const option = options.find((o) => o.id === optionId);
  const maxQuantity = Math.max(1, option?.maxQuantity ?? 1);
  const rate = campus?.methods.find((m) => m.method === method);
  const itemsKobo = (option?.priceKobo ?? 0) * quantity;
  const totalKobo = itemsKobo + (rate?.feeKobo ?? 0);
  const phone = normalizeNgPhone(buyerPhone);
  const needsCode = !phone || phone !== props.signedInPhone;
  const codeSent = needsCode && codeSentTo !== null && codeSentTo === phone;
  const podOverLimit = totalKobo > props.payOnDelivery.maxOrderKobo;

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const methodFields = campus?.methods ?? [];

  function chooseCampus(id: string) {
    setCampusId(id);
    const next = campuses.find((c) => c.id === id);
    setMethod(next?.methods[0]?.method ?? "");
    setPickupPointId("");
    setHostelId("");
  }

  function clearError(field: string) {
    setErrors((e) => {
      if (!e[field]) return e;
      const rest = { ...e };
      delete rest[field];
      return rest;
    });
    setFormError(null);
  }

  async function sendCode() {
    if (!phone) {
      setErrors((e) => ({ ...e, buyerPhone: "Enter a Nigerian phone number, e.g. 0803 123 4567" }));
      return;
    }
    setBusy(true);
    const res = await api<{ resendInSeconds: number }>("/api/checkout/code", { method: "POST", json: { phone: buyerPhone } });
    setBusy(false);
    if (!res.ok) {
      setErrors((e) => ({ ...e, ...(res.error.details?.fields ?? {}) }));
      setFormError(res.error.message);
      return;
    }
    setCodeSentTo(phone);
    setResendIn(res.data.resendInSeconds);
    setOtpCode("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (needsCode && !codeSent) {
      // Check the easy things before texting a code.
      const missing: Record<string, string> = {};
      if (buyerName.trim().length < 2) missing.buyerName = "Enter your name";
      if (!phone) missing.buyerPhone = "Enter a Nigerian phone number, e.g. 0803 123 4567";
      if (method === "PICKUP_POINT" && !pickupPointId) missing.pickupPointId = "Choose a pickup point";
      if (method === "CAMPUS_DELIVERY" && deliveryNote.trim().length < 2) missing.deliveryNote = hostelId ? "Add your room or block" : "Say where to bring it";
      if (method === "SUPPLIER_ARRANGED" && deliveryNote.trim().length < 5) missing.deliveryNote = "Enter the address or place";
      if (Object.keys(missing).length > 0) {
        setErrors(missing);
        return;
      }
      await sendCode();
      return;
    }
    setBusy(true);
    const res = await api<{ trackingUrl: string }>("/api/orders", {
      method: "POST",
      json: {
        storeSlug: props.storeSlug,
        itemCode: props.itemCode,
        variantId: optionId,
        quantity,
        campusId,
        deliveryMethod: method,
        pickupPointId: method === "PICKUP_POINT" ? pickupPointId : undefined,
        hostelId: method === "CAMPUS_DELIVERY" && hostelId ? hostelId : undefined,
        deliveryNote: method === "PICKUP_POINT" ? undefined : deliveryNote,
        buyerName,
        buyerPhone,
        paymentMethod,
        otpCode: needsCode ? otpCode : undefined,
      },
    });
    if (!res.ok) {
      setBusy(false);
      const fields = res.error.details?.fields ?? {};
      setErrors(fields);
      if (Object.keys(fields).length === 0 || res.error.code !== "validation_failed") setFormError(res.error.message);
      return;
    }
    router.push(res.data.trackingUrl);
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
      <Card className="space-y-3">
        <div className="flex items-center gap-3">
          {props.image && (
            // eslint-disable-next-line @next/next/no-img-element -- pre-sized thumbnail
            <img src={props.image} alt="" width={56} height={56} className="size-14 shrink-0 rounded-lg bg-stone-100 object-cover" />
          )}
          <h2 className="font-bold">{props.title}</h2>
        </div>
        {options.length > 1 && (
          <Field label="Option" htmlFor="variantId" error={errors.variantId}>
            <Select
              id="variantId"
              value={optionId}
              onChange={(e) => {
                setOptionId(e.target.value);
                setQuantity(1);
                clearError("variantId");
              }}
            >
              {options.map((o) => (
                <option key={o.id} value={o.id} disabled={o.maxQuantity === 0}>
                  {o.label} · {formatNaira(o.priceKobo)}
                  {o.maxQuantity === 0 ? " (sold out)" : ""}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Quantity" htmlFor="quantity" error={errors.quantity}>
          <Select
            id="quantity"
            value={quantity}
            onChange={(e) => {
              setQuantity(Number(e.target.value));
              clearError("quantity");
            }}
          >
            {Array.from({ length: maxQuantity }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">Delivery</h2>
        {campuses.length > 1 && (
          <Field label="Campus" htmlFor="campusId" error={errors.campusId}>
            <Select id="campusId" value={campusId} onChange={(e) => chooseCampus(e.target.value)}>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.shortName} · {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold text-stone-800">How do you want it{campuses.length === 1 && campus ? ` on ${campus.shortName}` : ""}?</legend>
          {methodFields.map((m) => (
            <label key={m.method} className="flex min-h-11 items-start gap-3 rounded-xl px-3 py-2 ring-1 ring-stone-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500">
              <input
                type="radio"
                name="deliveryMethod"
                value={m.method}
                checked={method === m.method}
                onChange={() => {
                  setMethod(m.method);
                  clearError("deliveryMethod");
                }}
                className="mt-1 size-5 accent-brand-600"
              />
              <span className="flex-1">
                {METHOD_LABEL[m.method]}
                {m.note && <span className="block text-sm text-stone-500">{m.note}</span>}
              </span>
              <span className="font-semibold tabular-nums">{m.feeKobo === 0 ? "Free" : formatNaira(m.feeKobo)}</span>
            </label>
          ))}
          {errors.deliveryMethod && <p className="text-sm text-red-700">{errors.deliveryMethod}</p>}
        </fieldset>

        {method === "PICKUP_POINT" && campus && (
          <Field label="Pickup point" htmlFor="pickupPointId" error={errors.pickupPointId} hint={campus.pickupPoints.find((p) => p.id === pickupPointId)?.description ?? undefined}>
            <Select
              id="pickupPointId"
              value={pickupPointId}
              aria-invalid={!!errors.pickupPointId}
              onChange={(e) => {
                setPickupPointId(e.target.value);
                clearError("pickupPointId");
              }}
            >
              <option value="">Choose a pickup point</option>
              {campus.pickupPoints.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {method === "CAMPUS_DELIVERY" && campus && (
          <>
            <Field label="Hostel" htmlFor="hostelId" error={errors.hostelId} hint="Or leave it and say where below (e.g. your department)">
              <Select
                id="hostelId"
                value={hostelId}
                onChange={(e) => {
                  setHostelId(e.target.value);
                  clearError("hostelId");
                }}
              >
                <option value="">Not a hostel</option>
                {campus.hostels.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={hostelId ? "Room or block" : "Where to bring it"} htmlFor="deliveryNote" error={errors.deliveryNote}>
              <Input
                id="deliveryNote"
                value={deliveryNote}
                maxLength={200}
                aria-invalid={!!errors.deliveryNote}
                placeholder={hostelId ? "e.g. Block C, room 214" : "e.g. Faculty of Engineering, main entrance"}
                onChange={(e) => {
                  setDeliveryNote(e.target.value);
                  clearError("deliveryNote");
                }}
              />
            </Field>
          </>
        )}
        {method === "SUPPLIER_ARRANGED" && (
          <Field label="Address or place" htmlFor="deliveryNote" error={errors.deliveryNote} hint="The seller will tell you how it's sent and when.">
            <Input
              id="deliveryNote"
              value={deliveryNote}
              maxLength={200}
              aria-invalid={!!errors.deliveryNote}
              onChange={(e) => {
                setDeliveryNote(e.target.value);
                clearError("deliveryNote");
              }}
            />
          </Field>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">Your details</h2>
        <Field label="Your name" htmlFor="buyerName" error={errors.buyerName}>
          <Input
            id="buyerName"
            autoComplete="name"
            value={buyerName}
            maxLength={60}
            aria-invalid={!!errors.buyerName}
            onChange={(e) => {
              setBuyerName(e.target.value);
              clearError("buyerName");
            }}
          />
        </Field>
        <Field label="Phone number" htmlFor="buyerPhone" error={errors.buyerPhone} hint="For order updates and to arrange delivery.">
          <Input
            id="buyerPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0803 123 4567"
            value={buyerPhone}
            aria-invalid={!!errors.buyerPhone}
            onChange={(e) => {
              setBuyerPhone(e.target.value);
              clearError("buyerPhone");
            }}
          />
        </Field>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">Payment</h2>
        <fieldset className="space-y-2">
          <legend className="sr-only">How you&apos;ll pay</legend>
          <label className="flex min-h-11 items-start gap-3 rounded-xl px-3 py-2 ring-1 ring-stone-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500">
            <input type="radio" name="paymentMethod" checked={paymentMethod === "BANK_TRANSFER"} onChange={() => setPaymentMethod("BANK_TRANSFER")} className="mt-1 size-5 accent-brand-600" />
            <span>
              Bank transfer
              <span className="block text-sm text-stone-500">
                You get an account number to pay into from any bank app, valid for {props.paymentMinutes} minutes. CampusPlug holds the money until you receive your order.
              </span>
            </span>
          </label>
          {props.payOnDelivery.offered && (
            <label className="flex min-h-11 items-start gap-3 rounded-xl px-3 py-2 ring-1 ring-stone-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500">
              <input
                type="radio"
                name="paymentMethod"
                checked={paymentMethod === "PAY_ON_DELIVERY"}
                onChange={() => {
                  setPaymentMethod("PAY_ON_DELIVERY");
                  clearError("paymentMethod");
                }}
                className="mt-1 size-5 accent-brand-600"
              />
              <span>
                Pay on delivery
                <span className="block text-sm text-stone-500">
                  Pay the seller in cash when you get it.
                  {podOverLimit && ` For orders up to ${formatNaira(props.payOnDelivery.maxOrderKobo)}, or more once you've completed a few orders.`}
                </span>
              </span>
            </label>
          )}
          {errors.paymentMethod && <p className="text-sm text-red-700">{errors.paymentMethod}</p>}
        </fieldset>
      </Card>

      <Card className="space-y-2" aria-live="polite">
        <dl className="space-y-1 text-[15px]" aria-label="Order total">
          <div className="flex justify-between gap-3">
            <dt>
              {quantity} × {option?.label && options.length > 1 ? `${props.title} (${option.label})` : props.title}
            </dt>
            <dd className="shrink-0 tabular-nums">{formatNaira(itemsKobo)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Delivery</dt>
            <dd className="shrink-0 tabular-nums">{rate ? (rate.feeKobo === 0 ? "Free" : formatNaira(rate.feeKobo)) : "—"}</dd>
          </div>
          <div className="flex justify-between gap-3 border-t border-stone-200 pt-1 text-lg font-bold">
            <dt>Total</dt>
            <dd className="shrink-0 tabular-nums">{formatNaira(totalKobo)}</dd>
          </div>
        </dl>
      </Card>

      {codeSent && (
        <Card className="space-y-3 ring-brand-300">
          <Field label="6-digit code" htmlFor="otpCode" error={errors.otpCode} hint={`We sent it to ${formatNgPhone(phone!)} by SMS.`}>
            <Input
              id="otpCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              aria-invalid={!!errors.otpCode}
              autoFocus
              onChange={(e) => {
                setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                clearError("otpCode");
              }}
            />
          </Field>
          <button
            type="button"
            disabled={busy || resendIn > 0}
            onClick={() => void sendCode()}
            className="text-sm font-semibold text-brand-700 underline disabled:text-stone-400 disabled:no-underline"
          >
            {resendIn > 0 ? `Send a new code in ${resendIn}s` : "Send a new code"}
          </button>
        </Card>
      )}

      {formError && <Alert tone="error">{formError}</Alert>}

      <Button type="submit" block disabled={busy || !option || !method} className={cx("min-h-12 text-base")}>
        {busy ? "Please wait…" : needsCode && !codeSent ? "Continue: confirm my phone" : `Place order · ${formatNaira(totalKobo)}`}
      </Button>
      <p className="text-center text-xs text-stone-500">
        We use your name and number only for this order. See the{" "}
        <Link href="/privacy" className="underline">
          privacy notice
        </Link>
        .
      </p>
    </form>
  );
}
