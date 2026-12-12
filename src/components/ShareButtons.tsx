"use client";

import { useState } from "react";
import { translator, type Locale } from "@/lib/i18n";
import { whatsAppHref } from "@/lib/share";
import { Button } from "./ui";

const WHATSAPP_ICON = (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
  </svg>
);

/**
 * WhatsApp-first sharing. "Share on WhatsApp" is a plain link with the message filled in. "Share picture"
 * sends the product's share card with the message through the phone's share sheet (WhatsApp chats and
 * Status take it), or downloads it where the browser can't share files. "Copy link" falls back to a text
 * box to copy from when the clipboard isn't available.
 */
export function ShareButtons({
  url,
  message,
  card,
  label,
  locale = "en",
}: {
  url: string;
  message: string;
  card?: { url: string; fileName: string };
  label?: string;
  locale?: Locale;
}) {
  const t = translator(locale);
  const [note, setNote] = useState<string | null>(null);
  const [showLink, setShowLink] = useState(false);
  const [busy, setBusy] = useState(false);

  async function sharePicture() {
    if (!card) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(card.url);
      if (!res.ok) throw new Error(`card ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], card.fileName, { type: blob.type || "image/jpeg" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: message });
        return;
      }
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = card.fileName;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
      setNote(t("share.pictureSaved"));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // closed the share sheet
      setNote(t("share.pictureFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    setNote(null);
    try {
      await navigator.clipboard.writeText(url);
      setNote(t("share.linkCopied"));
    } catch {
      setShowLink(true);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <a
          href={whatsAppHref(message)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#187a42] px-4 text-[15px] font-semibold text-white hover:bg-[#146a39]"
        >
          {WHATSAPP_ICON}
          {label ?? t("share.whatsapp")}
        </a>
        {card && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void sharePicture()}>
            {busy ? t("share.gettingPicture") : t("share.picture")}
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={() => void copyLink()}>
          {t("share.copyLink")}
        </Button>
      </div>
      {card && (
        <p className="text-sm text-stone-600">
          <a href={`${card.url}?download=1`} download={card.fileName} className="font-semibold text-brand-700 underline">
            {t("share.download")}
          </a>{" "}
          {t("share.forStatus")}
        </p>
      )}
      {showLink && (
        <input
          readOnly
          value={url}
          aria-label={t("share.linkToCopy")}
          onFocus={(e) => e.currentTarget.select()}
          className="block w-full min-h-11 rounded-xl bg-white px-3 text-base ring-1 ring-stone-300"
        />
      )}
      {note && (
        <p role="status" className="text-sm text-brand-800">
          {note}
        </p>
      )}
    </div>
  );
}
