import Link from "next/link";
import { cx } from "../ui";

export type ResellerTab = "store" | "catalogue" | "settings";

const TABS: { key: ResellerTab; href: string; label: string }[] = [
  { key: "store", href: "/reseller", label: "My store" },
  { key: "catalogue", href: "/reseller/catalogue", label: "Find products" },
  { key: "settings", href: "/reseller/settings", label: "Settings" },
];

/** Tabs for the reseller area. A server component (no client JS); each page says which tab it is. */
export function ResellerTabs({ active }: { active: ResellerTab }) {
  return (
    <nav aria-label="Reseller" className="-mx-4 mb-5 overflow-x-auto border-b border-stone-200 px-4">
      <ul className="flex gap-1">
        {TABS.map((tab) => (
          <li key={tab.key}>
            <Link
              href={tab.href}
              aria-current={tab.key === active ? "page" : undefined}
              className={cx(
                "inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-[15px] font-semibold",
                tab.key === active ? "border-brand-600 text-brand-800" : "border-transparent text-stone-600 hover:text-stone-900",
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
