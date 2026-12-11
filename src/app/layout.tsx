import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { HeaderActions, HeaderActionsFallback, HeaderShell } from "@/components/AppHeader";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { PwaRegister } from "@/components/PwaRegister";
import "./globals.css";

export const metadata: Metadata = {
  // Makes share-card and other metadata URLs absolute (link previews need full URLs).
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
  title: { default: "CampusPlug", template: "%s · CampusPlug" },
  description: "Resell campus products on WhatsApp with no stock and no upfront money. Built for Nigerian university students.",
  applicationName: "CampusPlug",
  appleWebApp: { capable: true, title: "CampusPlug", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#0b8050",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:p-2">
          Skip to content
        </a>
        <HeaderShell>
          <Suspense fallback={<HeaderActionsFallback />}>
            <HeaderActions />
          </Suspense>
        </HeaderShell>
        <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-5">
          {children}
        </main>
        <footer className="border-t border-stone-200 bg-white">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 text-sm text-stone-600">
            <Link href="/privacy" className="hover:text-stone-900">
              Privacy
            </Link>
            <Link href="/prohibited-items" className="hover:text-stone-900">
              Prohibited items
            </Link>
            <span className="ml-auto">
              <LanguageSwitcher />
            </span>
          </div>
        </footer>
        <PwaRegister />
      </body>
    </html>
  );
}
