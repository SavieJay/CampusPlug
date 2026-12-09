import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-sm space-y-3 py-10 text-center">
      <h1 className="text-xl font-bold">Page not found</h1>
      <p className="text-stone-600">The link may be wrong, or the store may have closed.</p>
      <Link href="/" className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 font-semibold text-white">
        Go home
      </Link>
    </div>
  );
}
