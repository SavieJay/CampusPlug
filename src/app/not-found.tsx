import Link from "next/link";
import { LocalizedText } from "@/components/LocalizedText";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-sm space-y-3 py-10 text-center">
      <h1 className="text-xl font-bold">
        <LocalizedText k="notFound.title" />
      </h1>
      <p className="text-stone-600">
        <LocalizedText k="notFound.body" />
      </p>
      <Link href="/" className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 font-semibold text-white">
        <LocalizedText k="notFound.home" />
      </Link>
    </div>
  );
}
