"use client";

import { useState } from "react";
import { Button } from "./ui";

/** WhatsApp-first share: opens wa.me with a ready message; falls back to the native share sheet or copying. */
export function ShareStoreButton({ url, storeName }: { url: string; storeName: string }) {
  const [copied, setCopied] = useState(false);
  const text = `Check out ${storeName} on CampusPlug. Order and get it delivered on campus: ${url}`;
  const waHref = `https://wa.me/?text=${encodeURIComponent(text)}`;

  return (
    <div className="flex flex-wrap gap-2">
      <a href={waHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#1f8f4e] px-4 text-[15px] font-semibold text-white hover:bg-[#187a42]">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
          <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
        </svg>
        Share on WhatsApp
      </a>
      <Button
        type="button"
        variant="secondary"
        onClick={async () => {
          try {
            if (navigator.share) {
              await navigator.share({ title: storeName, text, url });
              return;
            }
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {}
        }}
      >
        {copied ? "Link copied" : "Share or copy link"}
      </Button>
    </div>
  );
}
