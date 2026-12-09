"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { formatNaira, parseNairaInput } from "@/lib/money";
import { Alert, Button, Card, Field, Input, Select, cx } from "../ui";
import { api, formatKB, preparePhoto, uploadPhoto, type ApiError, type PreparedPhoto } from "./api";

export type VariantRow = {
  key: string;
  id?: string;
  label: string;
  stock: string;
  price: string;
  isActive: boolean;
  hasOrders: boolean;
};

export type ProductFormValues = {
  title: string;
  description: string;
  categoryId: string;
  basePrice: string;
  marginMin: string;
  marginMax: string;
  allowPayOnDelivery: boolean;
  hasOptions: boolean;
  variants: VariantRow[];
};

export type PodTerms = { maxOrderKobo: number; trustedMinOrders: number; feePercent: string };

const MAX_PHOTOS = 6;
let rowSeq = 0;
const newRow = (partial: Partial<VariantRow> = {}): VariantRow => ({
  key: `row-${++rowSeq}`,
  label: "",
  stock: "",
  price: "",
  isActive: true,
  hasOrders: false,
  ...partial,
});

function toNumberOrNaN(v: string) {
  return v.trim() === "" ? Number.NaN : Number(v);
}

export function ProductForm({
  mode,
  productId,
  categories,
  initial,
  pod,
}: {
  mode: "create" | "edit";
  productId?: string;
  categories: { id: string; name: string }[];
  initial: ProductFormValues;
  pod: PodTerms;
}) {
  const router = useRouter();
  const ids = useId();
  const [v, setV] = useState<ProductFormValues>(initial);
  const [singleStock, setSingleStock] = useState(initial.hasOptions ? "" : (initial.variants[0]?.stock ?? ""));
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  // Free preview memory when the form goes away (previews of removed photos are freed on removal).
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  const removePhoto = (i: number) =>
    setPhotos((prev) => {
      const gone = prev[i];
      if (gone) {
        URL.revokeObjectURL(gone.previewUrl);
        previews.current.delete(gone.previewUrl);
      }
      return prev.filter((_, j) => j !== i);
    });

  const set = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) => setV((prev) => ({ ...prev, [key]: value }));
  const setRow = (key: string, patch: Partial<VariantRow>) =>
    setV((prev) => ({ ...prev, variants: prev.variants.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));

  function variantsPayload() {
    if (!v.hasOptions) {
      const keep = v.variants.find((r) => r.label === "Default") ?? (v.variants.length === 1 ? v.variants[0] : undefined);
      return [{ id: keep?.id, label: "Default", stock: toNumberOrNaN(singleStock), isActive: true }];
    }
    return v.variants.map((r) => ({ id: r.id, label: r.label, stock: toNumberOrNaN(r.stock), price: r.price, isActive: r.isActive }));
  }

  function payload() {
    return {
      title: v.title,
      description: v.description,
      categoryId: v.categoryId,
      basePrice: v.basePrice,
      marginMin: v.marginMin,
      marginMax: v.marginMax,
      allowPayOnDelivery: v.allowPayOnDelivery,
      variants: variantsPayload(),
    };
  }

  function showError(error: ApiError) {
    const fields = error.details?.fields;
    if (fields && Object.keys(fields).length > 0) {
      setErrors(fields);
      setFormError("Please check the highlighted fields.");
    } else {
      setFormError(error.message);
    }
    setProgress(null);
    requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  async function onPickPhotos(files: FileList | null) {
    if (!files?.length) return;
    setPhotoError(null);
    const room = MAX_PHOTOS - photos.length;
    const picked = Array.from(files).slice(0, room);
    if (files.length > room) setPhotoError(`You can add up to ${MAX_PHOTOS} photos.`);
    setPreparing(true);
    const ready: PreparedPhoto[] = [];
    for (const file of picked) {
      try {
        ready.push(await preparePhoto(file));
      } catch (err) {
        setPhotoError((err as Error).message);
      }
    }
    ready.forEach((p) => previews.current.add(p.previewUrl));
    setPhotos((prev) => [...prev, ...ready]);
    setPreparing(false);
    if (fileInput.current) fileInput.current.value = "";
  }

  /**
   * Next.js keeps this page mounted (hidden) after navigating away, so a fresh "Add a product" visit
   * would otherwise show the last product's fields and photos. Clear everything once it's saved.
   */
  function resetAfterCreate() {
    previews.current.forEach((u) => URL.revokeObjectURL(u));
    previews.current.clear();
    setPhotos([]);
    setV(initial);
    setSingleStock("");
    setErrors({});
    setFormError(null);
    setPhotoError(null);
    setProgress(null);
  }

  async function submitCreate(publish: boolean) {
    const res = await api<{ product: { id: string } }>("/api/supplier/products", { method: "POST", json: payload() });
    if (!res.ok) return showError(res.error);
    const id = res.data.product.id;
    const go = (url: string) => {
      resetAfterCreate();
      router.push(url);
    };
    for (const [i, photo] of photos.entries()) {
      setProgress(`Uploading photo ${i + 1} of ${photos.length}…`);
      const up = await uploadPhoto(id, photo.blob);
      if (!up.ok) {
        go(`/supplier/products/${id}?notice=photo_failed`);
        return;
      }
    }
    if (!publish) {
      go(`/supplier/products/${id}?notice=draft_saved`);
      return;
    }
    setProgress("Publishing…");
    const st = await api<{ status: string }>(`/api/supplier/products/${id}/status`, { method: "POST", json: { action: "publish" } });
    const notice = st.ok ? (st.data.status === "PENDING_REVIEW" ? "in_review" : "published") : st.error.code;
    go(`/supplier/products/${id}?notice=${encodeURIComponent(notice)}`);
  }

  async function submitEdit() {
    const res = await api(`/api/supplier/products/${productId}`, { method: "PATCH", json: payload() });
    if (!res.ok) return showError(res.error);
    // Reload from the server so new options get their ids; the page remounts this form with fresh data.
    router.replace(`/supplier/products/${productId}?notice=saved`, { scroll: true });
    router.refresh();
  }

  async function submit(publish: boolean) {
    setErrors({});
    setFormError(null);
    if (mode === "create" && publish && photos.length === 0) {
      setFormError("Add at least one photo to publish, or save it as a draft.");
      requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
      return;
    }
    setProgress(mode === "create" ? "Saving…" : "Saving changes…");
    if (mode === "create") await submitCreate(publish);
    else await submitEdit();
  }

  const busy = progress !== null;
  const basePriceKobo = parseNairaInput(v.basePrice);
  const examplePrice = basePriceKobo ? formatNaira(basePriceKobo + 30_000) : null;
  const err = (key: string) => errors[key];
  const fid = (name: string) => `${ids}-${name}`;
  const described = (name: string) => (err(name) ? `${fid(name)}-error` : undefined);

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        void submit(submitter?.value !== "draft");
      }}
    >
      <div ref={errorRef}>{formError && <Alert tone="error">{formError}</Alert>}</div>

      {mode === "create" && (
        <Card className="space-y-3">
          <div>
            <h2 className="font-bold">Photos</h2>
            <p className="text-sm text-stone-600">Up to {MAX_PHOTOS}. The first one is the cover. We shrink them on your phone to save data.</p>
          </div>
          {photos.length > 0 && (
            <ul className="grid grid-cols-3 gap-2">
              {photos.map((p, i) => (
                <li key={p.previewUrl} className="space-y-1">
                  <div className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element -- local preview of a compressed photo */}
                    <img src={p.previewUrl} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-lg object-cover" />
                    {i === 0 && <span className="absolute left-1 top-1 rounded bg-brand-700 px-1.5 text-xs font-semibold text-white">Cover</span>}
                  </div>
                  <p className="text-xs text-stone-500">{formatKB(p.bytes)}</p>
                  <div className="flex flex-wrap gap-x-2 text-xs font-semibold">
                    {i > 0 && (
                      <button type="button" className="text-brand-700" onClick={() => setPhotos((prev) => [prev[i]!, ...prev.filter((_, j) => j !== i)])}>
                        Make cover
                      </button>
                    )}
                    <button type="button" className="text-red-700" onClick={() => removePhoto(i)} aria-label={`Remove photo ${i + 1}`}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {photoError && <Alert tone="warning">{photoError}</Alert>}
          <label
            className={cx(
              "flex min-h-11 cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-stone-300 px-4 text-[15px] font-semibold text-brand-700",
              (photos.length >= MAX_PHOTOS || preparing) && "pointer-events-none opacity-50",
            )}
          >
            {preparing ? "Preparing photos…" : photos.length ? "Add more photos" : "Add photos"}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              disabled={photos.length >= MAX_PHOTOS || preparing}
              onChange={(e) => void onPickPhotos(e.target.files)}
            />
          </label>
        </Card>
      )}

      <Card className="space-y-4">
        <Field label="Product name" htmlFor={fid("title")} error={err("title")}>
          <Input id={fid("title")} value={v.title} onChange={(e) => set("title", e.target.value)} maxLength={80} aria-invalid={!!err("title")} aria-describedby={described("title")} placeholder="e.g. Plantain chips (pack of 10)" />
        </Field>
        <Field label="Category" htmlFor={fid("category")} error={err("categoryId")}>
          <Select id={fid("category")} value={v.categoryId} onChange={(e) => set("categoryId", e.target.value)} aria-invalid={!!err("categoryId")}>
            <option value="">Choose a category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description" htmlFor={fid("description")} error={err("description")} hint="Size, condition, what's included, expiry date.">
          <textarea
            id={fid("description")}
            value={v.description}
            onChange={(e) => set("description", e.target.value)}
            maxLength={1500}
            rows={4}
            aria-invalid={!!err("description")}
            className="block w-full rounded-xl border-0 bg-white px-3 py-2.5 text-base text-stone-900 ring-1 ring-stone-300 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-brand-500 aria-[invalid=true]:ring-red-600"
          />
        </Field>
      </Card>

      <Card className="space-y-4">
        <h2 className="font-bold">Price and stock</h2>
        <Field label="Your price (₦)" htmlFor={fid("basePrice")} error={err("basePrice")} hint="What you get for each item. Resellers add their profit on top.">
          <Input id={fid("basePrice")} inputMode="decimal" value={v.basePrice} onChange={(e) => set("basePrice", e.target.value)} aria-invalid={!!err("basePrice")} placeholder="e.g. 2500" />
        </Field>

        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 size-5 accent-brand-600"
            checked={v.hasOptions}
            onChange={(e) => {
              const on = e.target.checked;
              setV((prev) => ({
                ...prev,
                hasOptions: on,
                variants: on && !prev.variants.some((r) => r.label && r.label !== "Default") ? [newRow({ stock: singleStock })] : prev.variants,
              }));
            }}
          />
          <span>
            <span className="font-semibold">It comes in different sizes, colours or packs</span>
            <span className="block text-sm text-stone-600">Each option has its own stock, and can have its own price.</span>
          </span>
        </label>

        {!v.hasOptions ? (
          <Field label="How many do you have?" htmlFor={fid("stock")} error={err("variants.0.stock")}>
            <Input id={fid("stock")} type="number" inputMode="numeric" min={0} value={singleStock} onChange={(e) => setSingleStock(e.target.value)} aria-invalid={!!err("variants.0.stock")} />
          </Field>
        ) : (
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-stone-800">Options</legend>
            {err("variants") && <p className="text-sm text-red-700">{err("variants")}</p>}
            {v.variants.map((row, i) => (
              <div key={row.key} className={cx("space-y-3 rounded-xl p-3 ring-1 ring-stone-200", !row.isActive && "bg-stone-50")}>
                <div className="grid grid-cols-[1fr_6rem] gap-2">
                  <Field label={`Option ${i + 1}`} htmlFor={`${fid("v")}-${row.key}-label`} error={err(`variants.${i}.label`)}>
                    <Input id={`${fid("v")}-${row.key}-label`} value={row.label} maxLength={40} onChange={(e) => setRow(row.key, { label: e.target.value })} placeholder="e.g. Large, Black" aria-invalid={!!err(`variants.${i}.label`)} />
                  </Field>
                  <Field label="Stock" htmlFor={`${fid("v")}-${row.key}-stock`} error={err(`variants.${i}.stock`)}>
                    <Input id={`${fid("v")}-${row.key}-stock`} type="number" inputMode="numeric" min={0} value={row.stock} onChange={(e) => setRow(row.key, { stock: e.target.value })} aria-invalid={!!err(`variants.${i}.stock`)} />
                  </Field>
                </div>
                <Field label="Different price? (₦, optional)" htmlFor={`${fid("v")}-${row.key}-price`} error={err(`variants.${i}.price`)}>
                  <Input id={`${fid("v")}-${row.key}-price`} inputMode="decimal" value={row.price} onChange={(e) => setRow(row.key, { price: e.target.value })} placeholder="Same as your price" aria-invalid={!!err(`variants.${i}.price`)} />
                </Field>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" className="size-5 accent-brand-600" checked={row.isActive} onChange={(e) => setRow(row.key, { isActive: e.target.checked })} />
                    Available to buy
                  </label>
                  {v.variants.length > 1 && (
                    <button
                      type="button"
                      className="font-semibold text-red-700"
                      onClick={() => setV((prev) => ({ ...prev, variants: prev.variants.filter((r) => r.key !== row.key) }))}
                    >
                      {row.hasOrders ? "Hide" : "Remove"}
                    </button>
                  )}
                </div>
                {row.hasOrders && <p className="text-xs text-stone-500">Bought before, so it can be hidden but not deleted.</p>}
              </div>
            ))}
            {v.variants.length < 20 && (
              <Button type="button" variant="secondary" block onClick={() => setV((prev) => ({ ...prev, variants: [...prev.variants, newRow()] }))}>
                Add another option
              </Button>
            )}
          </fieldset>
        )}
      </Card>

      <Card className="space-y-4">
        <div>
          <h2 className="font-bold">Reseller profit limits</h2>
          <p className="text-sm text-stone-600">
            Resellers choose their own profit per item, within your limits.
            {examplePrice && ` If a reseller adds ₦300, the buyer pays ${examplePrice} and you still get ${formatNaira(basePriceKobo!)}.`}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Smallest (₦)" htmlFor={fid("marginMin")} error={err("marginMin")}>
            <Input id={fid("marginMin")} inputMode="decimal" value={v.marginMin} onChange={(e) => set("marginMin", e.target.value)} placeholder="0" aria-invalid={!!err("marginMin")} />
          </Field>
          <Field label="Largest (₦)" htmlFor={fid("marginMax")} error={err("marginMax")} hint="Blank = no limit">
            <Input id={fid("marginMax")} inputMode="decimal" value={v.marginMax} onChange={(e) => set("marginMax", e.target.value)} aria-invalid={!!err("marginMax")} />
          </Field>
        </div>
      </Card>

      <Card>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 size-5 accent-brand-600" checked={v.allowPayOnDelivery} onChange={(e) => set("allowPayOnDelivery", e.target.checked)} />
          <span>
            <span className="font-semibold">Allow pay on delivery</span>
            <span className="block text-sm text-stone-600">
              Buyers pay you cash when they receive it: only for orders of {formatNaira(pod.maxOrderKobo)} or less, or buyers with {pod.trustedMinOrders}+
              completed orders. The reseller&apos;s profit and CampusPlug&apos;s {pod.feePercent} are then taken from your balance.
            </span>
          </span>
        </label>
      </Card>

      {progress && (
        <p role="status" className="text-center text-sm font-semibold text-brand-800">
          {progress}
        </p>
      )}
      {mode === "create" ? (
        <div className="space-y-3">
          <Button type="submit" value="publish" block disabled={busy || preparing}>
            Publish product
          </Button>
          <Button type="submit" value="draft" variant="secondary" block disabled={busy || preparing}>
            Save as draft
          </Button>
          {photos.length === 0 && <p className="text-center text-sm text-stone-500">Add at least one photo to publish.</p>}
        </div>
      ) : (
        <Button type="submit" value="save" block disabled={busy}>
          Save changes
        </Button>
      )}
    </form>
  );
}
