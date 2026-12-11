"use client";

import { useState } from "react";
import { itemShareText, whatsAppShareHref } from "@/lib/share";
import { Button, cx } from "./ui";
import { WhatsAppIcon } from "./WhatsAppIcon";

/**
 * Share tools for one product in a reseller's store. "Share photo card" sends the image itself
 * (for WhatsApp Status) through the phone's share sheet where the browser supports sharing files,
 * and downloads it otherwise.
 */
export function ShareItemTools({
  url,
  title,
  priceLabel,
  cardUrl,
  fileName,
  compact,
}: {
  url: string;
  title: string;
  priceLabel: string;
  cardUrl: string;
  fileName: string;
  compact?: boolean;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const text = itemShareText(title, priceLabel, url);
  const waHref = whatsAppShareHref(text);

  function flash(message: string) {
    setStatus(message);
    setTimeout(() => setStatus(null), 2500);
  }

  async function shareCard() {
    setStatus("Preparing photo card…");
    try {
      const res = await fetch(cardUrl);
      if (!res.ok) throw new Error("card");
      const blob = await res.blob();
      const file = new File([blob], fileName, { type: "image/jpeg" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text });
        setStatus(null);
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      flash("Photo card saved. Post it to your WhatsApp Status.");
    } catch (err) {
      if ((err as Error).name === "AbortError") return setStatus(null);
      flash("Couldn't get the photo card. Check your connection and try again.");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      flash("Link copied");
    } catch {
      flash(url);
    }
  }

  return (
    <div className="space-y-2">
      <div className={cx("flex flex-wrap gap-2", compact && "text-sm")}>
        <a
          href={waHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#1f8f4e] px-4 font-semibold text-white hover:bg-[#187a42]"
        >
          <WhatsAppIcon />
          WhatsApp
        </a>
        <Button type="button" variant="secondary" onClick={() => void shareCard()}>
          Share photo card
        </Button>
        <Button type="button" variant="ghost" onClick={() => void copy()}>
          Copy link
        </Button>
      </div>
      <p role="status" aria-live="polite" className="min-h-5 text-sm text-stone-600">
        {status}
      </p>
    </div>
  );
}
