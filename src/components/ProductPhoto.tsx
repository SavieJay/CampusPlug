import { cx } from "./ui";

/**
 * Product photos are already resized WebP files (a ≤360px thumbnail for lists, ≤1080px main image),
 * so they're served as-is instead of through the Next.js image optimizer.
 */
export function ProductPhoto({
  src,
  alt,
  size,
  priority,
  className,
}: {
  src: string | null | undefined;
  alt: string;
  size: number;
  priority?: boolean;
  className?: string;
}) {
  // A rounding in className replaces the default one (both in one attribute: the stylesheet picks).
  const rounded = className?.split(/\s+/).some((c) => c.startsWith("rounded-")) ? null : "rounded-lg";
  if (!src) return <div aria-hidden className={cx("shrink-0 bg-stone-200", rounded, className)} style={{ width: size, height: size }} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP from our own pipeline
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      className={cx("shrink-0 bg-stone-100 object-cover", rounded, className)}
    />
  );
}
