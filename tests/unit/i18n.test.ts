import { describe, expect, it } from "vitest";
import { translate, type MessageKey } from "@/lib/i18n";
import { en, pcm } from "@/lib/i18n/messages";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import { CANCEL_TEXT } from "@/server/orders/fulfilment";
import { CANCEL_REASON_TEXT } from "@/server/payments/settle";
import { DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL } from "@/server/trust/disputes";

/** Everything a buyer sees, from the home page to the tracking page: these must all have Pidgin. */
const BUYER_PREFIXES = [
  "home.",
  "notFound.",
  "pwa.offline",
  "pwa.tryAgain",
  "store.",
  "product.",
  "badge.",
  "delivery.",
  "share.",
  "report.",
  "checkout.",
  "pay.",
  "order.",
  "status.",
  "cancel.",
  "dispute.",
  "refund.",
  "rate.",
  "bank.",
];
const BUYER_NAV: MessageKey[] = ["nav.home", "nav.signIn", "nav.dashboard", "nav.account", "nav.skip", "nav.privacy", "nav.prohibited", "nav.language"];

const enKeys = Object.keys(en) as MessageKey[];
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("Pidgin dictionary", () => {
  it("has no keys that English doesn't", () => {
    const extra = Object.keys(pcm).filter((k) => !(k in en));
    expect(extra).toEqual([]);
  });

  it("uses the same placeholders as English in every string", () => {
    const mismatched = (Object.entries(pcm) as [MessageKey, string][])
      .filter(([k, v]) => JSON.stringify(placeholders(v)) !== JSON.stringify(placeholders(en[k])))
      .map(([k]) => k);
    expect(mismatched).toEqual([]);
  });

  it("covers every key on the buyer journey", () => {
    const buyerKeys = enKeys.filter((k) => BUYER_PREFIXES.some((p) => k.startsWith(p)) || BUYER_NAV.includes(k));
    expect(buyerKeys.length).toBeGreaterThan(200);
    expect(buyerKeys.filter((k) => !pcm[k]?.trim())).toEqual([]);
  });

  it("keeps money and placeholders intact when translating", () => {
    expect(translate("pcm", "refund.getBack", { amount: "₦2,500" })).toContain("₦2,500");
    expect(translate("en", "order.msg.refundBack", { amount: "₦2,500" })).toBe("₦2,500 comes back to you: see below.");
  });
});

describe("English buyer strings match the server's fixed labels", () => {
  // The tracking page now reads these from the dictionary; English must not drift from the shared tables.
  it("order statuses", () => {
    for (const [status, label] of Object.entries(ORDER_STATUS_LABEL)) expect(en[`status.${status}` as MessageKey]).toBe(label);
  });

  it("delivery methods", () => {
    for (const [method, label] of Object.entries(DELIVERY_METHOD_LABEL)) expect(en[`delivery.${method}` as MessageKey]).toBe(label);
  });

  it("cancel reasons", () => {
    for (const [code, text] of Object.entries({ ...CANCEL_TEXT, ...CANCEL_REASON_TEXT })) expect(en[`cancel.${code}` as MessageKey]).toBe(text);
  });

  it("dispute reasons and statuses", () => {
    for (const [reason, label] of Object.entries(DISPUTE_REASON_LABEL)) expect(en[`dispute.reason.${reason}` as MessageKey]).toBe(label);
    for (const [status, label] of Object.entries(DISPUTE_STATUS_LABEL)) expect(en[`dispute.status.${status}` as MessageKey]).toBe(label);
  });
});
