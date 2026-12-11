"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { dispatchLabel, MAX_DELIVERY_CODE_ATTEMPTS, type FlowMethod, type OrderAction } from "@/lib/order-flow";
import { formatNaira, type Kobo } from "@/lib/money";
import { api } from "../api";
import { DeliveryCodeForm } from "../orders/DeliveryCodeForm";
import { Alert, Button, Card, Field, Input, Select } from "../ui";

type Runner = { id: string; name: string | null };

type Props = {
  orderId: string;
  actions: OrderAction[];
  deliveryMethod: FlowMethod;
  payOnDelivery: boolean;
  totalKobo: Kobo;
  codeAttempts: number;
  runners: Runner[];
  runnerId: string | null;
  canAssignRunner: boolean;
};

/** What the supplier can do with an order right now, from the state machine in src/lib/order-flow.ts. */
export function OrderActions(props: Props) {
  const { orderId, actions, deliveryMethod } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<"decline" | "cancel" | "mark_delivered" | null>(null);
  const [reason, setReason] = useState("");
  const [trackingNote, setTrackingNote] = useState("");
  const has = (a: OrderAction) => actions.includes(a);

  async function act(action: OrderAction, extra: Record<string, string> = {}) {
    setBusy(true);
    setError(null);
    setFields({});
    const res = await api(`/api/supplier/orders/${orderId}`, { method: "POST", json: { action, ...extra } });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      setFields(res.error.details?.fields ?? {});
      router.refresh();
      return;
    }
    setConfirming(null);
    router.refresh();
  }

  const triesLeft = Math.max(0, MAX_DELIVERY_CODE_ATTEMPTS - props.codeAttempts);
  const nothingToDo = actions.length === 0 && !props.canAssignRunner;
  if (nothingToDo) return null;

  return (
    <div className="space-y-4">
      {error && !fields.trackingNote && <Alert tone="error">{error}</Alert>}

      {has("accept") && (
        <Card className="space-y-3">
          <h2 className="font-bold">New order</h2>
          <p className="text-sm text-stone-700">
            {props.payOnDelivery
              ? `The buyer pays ${formatNaira(props.totalKobo)} in cash at delivery. Accept only if you can deliver it.`
              : "The buyer has paid. CampusPlug holds the money until they get it. Accept only if you can deliver it."}
          </p>
          <Button type="button" block disabled={busy} onClick={() => void act("accept")}>
            Accept order
          </Button>
          {confirming !== "decline" ? (
            <Button type="button" variant="ghost" block disabled={busy} onClick={() => setConfirming("decline")}>
              I can&apos;t fill this order
            </Button>
          ) : (
            <ReasonConfirm
              label="Why not? (optional, the buyer sees this)"
              button={props.payOnDelivery ? "Decline order" : "Decline and refund the buyer"}
              reason={reason}
              setReason={setReason}
              busy={busy}
              onConfirm={() => void act("decline", reason ? { reason } : {})}
              onBack={() => setConfirming(null)}
            />
          )}
        </Card>
      )}

      {(has("pack") || has("dispatch")) && (
        <Card className="space-y-3">
          <h2 className="font-bold">Send it out</h2>
          {has("pack") && (
            <Button type="button" variant="secondary" block disabled={busy} onClick={() => void act("pack")}>
              Mark as packed
            </Button>
          )}
          {deliveryMethod === "SUPPLIER_ARRANGED" && (
            <Field label="How did you send it?" htmlFor="trackingNote" hint="Courier or park, and the tracking or waybill number. The buyer sees this." error={fields.trackingNote}>
              <Input id="trackingNote" value={trackingNote} maxLength={200} onChange={(e) => setTrackingNote(e.target.value)} aria-invalid={fields.trackingNote ? true : undefined} />
            </Field>
          )}
          <Button
            type="button"
            block
            disabled={busy}
            onClick={() => void act("dispatch", deliveryMethod === "SUPPLIER_ARRANGED" ? { trackingNote } : {})}
          >
            {dispatchLabel(deliveryMethod)}
          </Button>
          {has("cancel") &&
            (confirming !== "cancel" ? (
              <Button type="button" variant="ghost" block className="text-red-700" disabled={busy} onClick={() => setConfirming("cancel")}>
                Cancel this order
              </Button>
            ) : (
              <ReasonConfirm
                label="What happened? (optional, the buyer sees this)"
                button={props.payOnDelivery ? "Cancel order" : "Cancel and refund the buyer"}
                reason={reason}
                setReason={setReason}
                busy={busy}
                onConfirm={() => void act("cancel", reason ? { reason } : {})}
                onBack={() => setConfirming(null)}
              />
            ))}
        </Card>
      )}

      {props.canAssignRunner && props.runners.length > 0 && <RunnerPicker orderId={orderId} runners={props.runners} runnerId={props.runnerId} />}

      {has("deliver_with_code") && (
        <Card className="space-y-3">
          <h2 className="font-bold">Hand it over</h2>
          {props.payOnDelivery && <Alert tone="info">Collect {formatNaira(props.totalKobo)} in cash, then enter the buyer&apos;s code.</Alert>}
          {triesLeft > 0 ? (
            <DeliveryCodeForm url={`/api/supplier/orders/${orderId}`} triesLeft={triesLeft} />
          ) : (
            <Alert tone="warning">Too many wrong codes. Mark it delivered below; the buyer then confirms it.</Alert>
          )}
          {has("mark_delivered") &&
            (confirming !== "mark_delivered" ? (
              <Button type="button" variant="ghost" block disabled={busy} onClick={() => setConfirming("mark_delivered")}>
                Delivered, but no code?
              </Button>
            ) : (
              <div className="space-y-2 rounded-xl bg-stone-50 p-3">
                <p className="text-sm text-stone-700">
                  We&apos;ll ask the buyer to confirm. You&apos;re paid when they do, or automatically after 48 hours if they don&apos;t report a problem.
                </p>
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirming(null)}>
                    Back
                  </Button>
                  <Button type="button" className="flex-1" disabled={busy} onClick={() => void act("mark_delivered")}>
                    Mark as delivered
                  </Button>
                </div>
              </div>
            ))}
        </Card>
      )}
    </div>
  );
}

function ReasonConfirm(props: { label: string; button: string; reason: string; setReason: (v: string) => void; busy: boolean; onConfirm: () => void; onBack: () => void }) {
  return (
    <div className="space-y-2 rounded-xl bg-stone-50 p-3">
      <Field label={props.label} htmlFor="reason">
        <Input id="reason" value={props.reason} maxLength={200} onChange={(e) => props.setReason(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={props.busy} onClick={props.onBack}>
          Back
        </Button>
        <Button type="button" variant="danger" className="flex-1" disabled={props.busy} onClick={props.onConfirm}>
          {props.button}
        </Button>
      </div>
    </div>
  );
}

function RunnerPicker({ orderId, runners, runnerId }: { orderId: string; runners: Runner[]; runnerId: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState(runnerId ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  async function save() {
    setBusy(true);
    setMessage(null);
    const res = await api(`/api/supplier/orders/${orderId}/runner`, { method: "POST", json: { runnerId: value || null } });
    setBusy(false);
    if (!res.ok) {
      setMessage({ tone: "error", text: res.error.details?.fields?.runnerId ?? res.error.message });
      return;
    }
    setMessage({ tone: "success", text: value ? "Runner assigned. We've texted them the details." : "Runner removed." });
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Runner</h2>
      <Field label="Who's taking it?" htmlFor="runnerId" hint="Runners see the buyer's name, phone and where to deliver, and enter the buyer's code at handover.">
        <Select id="runnerId" value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">I&apos;ll deliver it myself</option>
          {runners.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name ?? "Runner"}
            </option>
          ))}
        </Select>
      </Field>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="button" variant="secondary" block disabled={busy || value === (runnerId ?? "")} onClick={() => void save()}>
        Save runner
      </Button>
    </Card>
  );
}
