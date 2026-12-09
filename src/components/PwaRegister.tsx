"use client";

import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "cp_install_dismissed";

/**
 * Registers the service worker (production builds only, so it never caches stale dev bundles)
 * and shows an "Install app" bar when the browser offers installation.
 */
export function PwaRegister({ installLabel = "Install app" }: { installLabel?: string }) {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const enabled = process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_ENABLE_SW === "1";
    if (enabled && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }

    const onPrompt = (e: Event) => {
      e.preventDefault();
      let dismissed = false;
      try {
        dismissed = localStorage.getItem(DISMISS_KEY) === "1";
      } catch {}
      if (!dismissed) setInstallEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!installEvent) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white p-3 shadow-lg" role="region" aria-label="Install app">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
        <p className="text-sm text-stone-700">Add CampusPlug to your home screen. It opens fast and uses less data.</p>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className="min-h-11 rounded-xl px-3 text-sm font-semibold text-stone-600"
            onClick={() => {
              try {
                localStorage.setItem(DISMISS_KEY, "1");
              } catch {}
              setInstallEvent(null);
            }}
          >
            Not now
          </button>
          <button
            type="button"
            className="min-h-11 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
            onClick={async () => {
              await installEvent.prompt();
              await installEvent.userChoice.catch(() => null);
              setInstallEvent(null);
            }}
          >
            {installLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
