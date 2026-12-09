"use client";

import Link from "next/link";
import { useState } from "react";
import { translator, type Locale } from "@/lib/i18n";
import { slugify } from "@/lib/slug";
import { Alert, Button, Field, Input, Select } from "./ui";

type Campus = { id: string; name: string; shortName: string; city: string };

export function OnboardingForm({
  locale,
  campuses,
  initial,
  hasSupplier,
  hasReseller,
  storeBaseUrl,
}: {
  locale: Locale;
  storeBaseUrl: string;
  campuses: Campus[];
  initial: { name: string; homeCampusId: string; consent: boolean; becomeSupplier: boolean; becomeReseller: boolean };
  hasSupplier: boolean;
  hasReseller: boolean;
}) {
  const t = translator(locale);
  const [name, setName] = useState(initial.name);
  const [campusId, setCampusId] = useState(initial.homeCampusId);
  const [becomeSupplier, setBecomeSupplier] = useState(initial.becomeSupplier && !hasSupplier);
  const [becomeReseller, setBecomeReseller] = useState(initial.becomeReseller && !hasReseller);
  const [businessName, setBusinessName] = useState("");
  const [storeName, setStoreName] = useState("");
  const [storeSlug, setStoreSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [consent, setConsent] = useState(initial.consent);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/account/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          homeCampusId: campusId,
          consent,
          becomeSupplier,
          becomeReseller,
          businessName: becomeSupplier ? businessName : undefined,
          storeName: becomeReseller ? storeName : undefined,
          storeSlug: becomeReseller ? storeSlug : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok) {
        window.location.assign(json.redirectTo ?? "/dashboard");
        return;
      }
      const err = json.error ?? {};
      if (err.details?.fields) setErrors(err.details.fields);
      else if (err.details?.field) setErrors({ [err.details.field]: err.message });
      else setFormError(err.message ?? t("common.tryAgain"));
    } catch {
      setFormError(t("common.offline"));
    }
    setBusy(false);
  }

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {formError && <Alert tone="error">{formError}</Alert>}

      <Field label={t("onboarding.name")} htmlFor="name" error={errors.name}>
        <Input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} />
      </Field>

      <Field label={t("onboarding.campus")} htmlFor="campus" error={errors.homeCampusId}>
        <Select id="campus" value={campusId} onChange={(e) => setCampusId(e.target.value)} aria-invalid={!!errors.homeCampusId}>
          <option value="">{t("onboarding.chooseCampus")}</option>
          {campuses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.shortName} · {c.name}
            </option>
          ))}
        </Select>
      </Field>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-stone-800">{t("onboarding.howWillYouUse")}</legend>

        <RoleOption
          id="role-supplier"
          checked={becomeSupplier || hasSupplier}
          disabled={hasSupplier}
          onChange={setBecomeSupplier}
          title={t("onboarding.supplier")}
          hint={t("onboarding.supplierHint")}
        >
          {becomeSupplier && (
            <Field label={t("onboarding.businessName")} htmlFor="businessName" error={errors.businessName}>
              <Input id="businessName" value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Mama Titi Provisions" />
            </Field>
          )}
        </RoleOption>

        <RoleOption
          id="role-reseller"
          checked={becomeReseller || hasReseller}
          disabled={hasReseller}
          onChange={setBecomeReseller}
          title={t("onboarding.reseller")}
          hint={t("onboarding.resellerHint")}
        >
          {becomeReseller && (
            <div className="space-y-3">
              <Field label={t("onboarding.storeName")} htmlFor="storeName" error={errors.storeName}>
                <Input
                  id="storeName"
                  value={storeName}
                  placeholder="e.g. Ada's Snacks Plug"
                  onChange={(e) => {
                    setStoreName(e.target.value);
                    if (!slugEdited) setStoreSlug(slugify(e.target.value, 30));
                  }}
                />
              </Field>
              <Field label={t("onboarding.storeSlug")} htmlFor="storeSlug" error={errors.storeSlug} hint={`${storeBaseUrl}/s/${storeSlug || "your-store"}`}>
                <Input
                  id="storeSlug"
                  value={storeSlug}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setStoreSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                  }}
                />
              </Field>
            </div>
          )}
        </RoleOption>
        <p className="text-sm text-stone-500">{t("onboarding.buyerOnly")}</p>
      </fieldset>

      <div className="space-y-1">
        <label className="flex items-start gap-3 text-sm text-stone-700">
          <input
            type="checkbox"
            className="mt-0.5 size-5 shrink-0 accent-brand-600"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            aria-invalid={!!errors.consent}
          />
          <span>
            {t("onboarding.consent")}{" "}
            <Link href="/privacy" target="_blank" className="font-semibold text-brand-700 underline">
              Privacy notice
            </Link>
          </span>
        </label>
        {errors.consent && (
          <p role="alert" className="text-sm text-red-700">
            {errors.consent}
          </p>
        )}
      </div>

      <Button type="submit" block disabled={busy}>
        {busy ? t("common.loading") : t("onboarding.submit")}
      </Button>
    </form>
  );
}

function RoleOption({
  id,
  checked,
  disabled,
  onChange,
  title,
  hint,
  children,
}: {
  id: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
  title: string;
  hint: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`rounded-xl p-3 ring-1 ${checked ? "bg-brand-50 ring-brand-200" : "bg-white ring-stone-200"}`}>
      <label htmlFor={id} className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-brand-600"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>
          <span className="block font-semibold text-stone-900">{title}</span>
          <span className="block text-sm text-stone-600">{hint}</span>
        </span>
      </label>
      {children && <div className="mt-3 pl-8">{children}</div>}
    </div>
  );
}
