import type { Metadata } from "next";
import { LocalizedText } from "@/components/LocalizedText";

export const metadata: Metadata = { title: "Offline" };

/**
 * Precached by the service worker and shown when a page can't load without a connection. It stays fully
 * static, so the text switches to the visitor's language on the client from the locale cookie.
 */
export default function OfflinePage() {
  return (
    <div className="mx-auto max-w-sm space-y-3 py-10 text-center">
      <p aria-hidden className="text-5xl">📶</p>
      <h1 className="text-xl font-bold">
        <LocalizedText k="pwa.offlineTitle" />
      </h1>
      <p className="text-stone-600">
        <LocalizedText k="pwa.offlineBody" />
      </p>
      {/* A full page load on purpose: client-side navigation can't work while offline. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 font-semibold text-white">
        <LocalizedText k="pwa.tryAgain" />
      </a>
    </div>
  );
}
