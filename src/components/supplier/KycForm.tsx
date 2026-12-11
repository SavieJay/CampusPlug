"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Field, Input, Select } from "../ui";

/** BVN or NIN, checked against the record's name (D65). Only the last 4 digits are kept. */
export function KycForm() {
  const router = useRouter();
  const [idType, setIdType] = useState<"BVN" | "NIN">("BVN");
  const [idNumber, setIdNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ status: string; reason: string | null } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    setResult(null);
    const res = await api<{ status: string; reason: string | null }>("/api/supplier/kyc", { method: "POST", json: { idType, idNumber } });
    setBusy(false);
    if (!res.ok) {
      setFields(res.error.details?.fields ?? {});
      setError(res.error.details?.fields ? null : res.error.message);
      return;
    }
    setResult(res.data);
    if (res.data.status !== "REJECTED") setIdNumber("");
    router.refresh();
  }

  return (
    <form className="space-y-3" onSubmit={(e) => void submit(e)}>
      <Field label="Use your" htmlFor="kyc-type">
        <Select id="kyc-type" value={idType} onChange={(e) => setIdType(e.target.value as "BVN" | "NIN")}>
          <option value="BVN">BVN (Bank Verification Number)</option>
          <option value="NIN">NIN (National Identification Number)</option>
        </Select>
      </Field>
      <Field label={`Your ${idType}`} htmlFor="kyc-number" error={fields.idNumber} hint="11 digits. We keep only the last 4.">
        <Input
          id="kyc-number"
          inputMode="numeric"
          autoComplete="off"
          maxLength={14}
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value)}
          aria-invalid={fields.idNumber ? true : undefined}
          className="font-mono"
        />
      </Field>
      {result?.status === "REJECTED" && <Alert tone="error">{result.reason}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" block disabled={busy || idNumber.replace(/\s/g, "").length !== 11}>
        {busy ? "Checking…" : "Verify me"}
      </Button>
    </form>
  );
}
