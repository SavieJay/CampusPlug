"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

const time = new Intl.DateTimeFormat("en-NG", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/**
 * Shown on catalogue pages the service worker served from the phone (DECISIONS D67): when they were saved,
 * and that prices and stock may have moved since. Nothing shows while online.
 */
export function OfflineNotice({ savedAt }: { savedAt: string }) {
  const offline = useSyncExternalStore(
    subscribe,
    () => !navigator.onLine,
    () => false,
  );
  if (!offline) return null;
  return (
    <p role="status" className="rounded-xl bg-accent-100 px-3 py-2 text-sm text-stone-800 ring-1 ring-accent-400" data-testid="offline-notice">
      You&apos;re offline. This is the catalogue as saved on your phone ({time.format(new Date(savedAt))}): prices and stock
      may have changed. Adding products to your store needs a connection.
    </p>
  );
}
