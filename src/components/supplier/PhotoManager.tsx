"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Alert, Card, cx } from "../ui";
import { api, preparePhoto, uploadPhoto, type UploadedImage } from "./api";

const MAX_PHOTOS = 6;

/** Photos of an existing product. Changes are saved straight away. */
export function PhotoManager({ productId, initial }: { productId: string; initial: UploadedImage[] }) {
  const router = useRouter();
  const [images, setImages] = useState(initial);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const busy = status !== null;

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const picked = Array.from(files).slice(0, MAX_PHOTOS - images.length);
    if (files.length > picked.length) setError(`You can have up to ${MAX_PHOTOS} photos.`);
    for (const [i, file] of picked.entries()) {
      setStatus(`Uploading photo ${i + 1} of ${picked.length}…`);
      try {
        const prepared = await preparePhoto(file);
        const res = await uploadPhoto(productId, prepared.blob);
        URL.revokeObjectURL(prepared.previewUrl);
        if (!res.ok) {
          setError(res.error.message);
          break;
        }
        setImages((prev) => [...prev, res.data.image]);
      } catch (err) {
        setError((err as Error).message);
        break;
      }
    }
    setStatus(null);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  async function remove(id: string) {
    setError(null);
    setStatus("Removing photo…");
    const res = await api(`/api/supplier/products/${productId}/images/${id}`, { method: "DELETE" });
    if (res.ok) setImages((prev) => prev.filter((i) => i.id !== id));
    else setError(res.error.message);
    setStatus(null);
    router.refresh();
  }

  async function makeCover(id: string) {
    setError(null);
    const next = [images.find((i) => i.id === id)!, ...images.filter((i) => i.id !== id)];
    setStatus("Saving order…");
    const res = await api(`/api/supplier/products/${productId}/images`, { method: "PUT", json: { ids: next.map((i) => i.id) } });
    if (res.ok) setImages(next);
    else setError(res.error.message);
    setStatus(null);
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="font-bold">Photos</h2>
        <p className="text-sm text-stone-600">Up to {MAX_PHOTOS}. The first one is the cover resellers share.</p>
      </div>
      {images.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2">
          {images.map((img, i) => (
            <li key={img.id} className="space-y-1">
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP thumbnail */}
                <img src={img.thumbUrl ?? img.url} alt={`Photo ${i + 1}`} loading="lazy" className="aspect-square w-full rounded-lg bg-stone-100 object-cover" />
                {i === 0 && <span className="absolute left-1 top-1 rounded bg-brand-700 px-1.5 text-xs font-semibold text-white">Cover</span>}
              </div>
              <div className="flex flex-wrap gap-x-2 text-xs font-semibold">
                {i > 0 && (
                  <button type="button" disabled={busy} className="text-brand-700 disabled:opacity-50" onClick={() => void makeCover(img.id)}>
                    Make cover
                  </button>
                )}
                <button type="button" disabled={busy} className="text-red-700 disabled:opacity-50" aria-label={`Remove photo ${i + 1}`} onClick={() => void remove(img.id)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Alert tone="warning">Add at least one photo before publishing.</Alert>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {status && (
        <p role="status" className="text-sm font-semibold text-brand-800">
          {status}
        </p>
      )}
      <label
        className={cx(
          "flex min-h-11 cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-stone-300 px-4 text-[15px] font-semibold text-brand-700",
          (images.length >= MAX_PHOTOS || busy) && "pointer-events-none opacity-50",
        )}
      >
        {images.length ? "Add more photos" : "Add photos"}
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          disabled={images.length >= MAX_PHOTOS || busy}
          onChange={(e) => void add(e.target.files)}
        />
      </label>
    </Card>
  );
}
