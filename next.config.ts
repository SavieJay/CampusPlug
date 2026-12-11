import type { NextConfig } from "next";

// Headers are fixed at build time: build with the production environment (APP_URL, S3_PUBLIC_BASE_URL) set.
const isDev = process.env.NODE_ENV === "development";
const https = (process.env.APP_URL ?? "").startsWith("https://");
const photoOrigin = (() => {
  try {
    return process.env.S3_PUBLIC_BASE_URL ? new URL(process.env.S3_PUBLIC_BASE_URL).origin : "";
  } catch {
    return "";
  }
})();

/**
 * Content-Security-Policy without nonces (DECISIONS D68): nonces would make every page render per request and lose
 * the prerendered shells that keep 3G loads fast. No third-party script, style, frame or connection is allowed;
 * inline scripts are Next's own bootstrap. Photos may come from the storage bucket's public URL.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data:${photoOrigin ? ` ${photoOrigin}` : ""}`,
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(https ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(), microphone=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(https ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    // Small phones on 3G: cap generated widths and prefer WebP.
    formats: ["image/webp"],
    deviceSizes: [360, 480, 640, 828],
    imageSizes: [56, 96, 160, 240, 320],
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      {
        // Order tracking links are secret (D44): never cache them in shared caches or leak them as a referrer.
        source: "/o/:token*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
