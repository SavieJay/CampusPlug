import Link from "next/link";
import { cx } from "./ui";

export type Tab = { key: string; href: string; label: string; count?: number };

/** A row of link tabs (server component, no client JS). `active` is the key of the current one. */
export function Tabs({ label, tabs, active, className }: { label: string; tabs: Tab[]; active: string; className?: string }) {
  return (
    <nav aria-label={label} className={cx("-mx-4 mb-5 overflow-x-auto border-b border-stone-200 px-4", className)}>
      <ul className="flex gap-1">
        {tabs.map((tab) => (
          <li key={tab.key}>
            <Link
              href={tab.href}
              aria-current={tab.key === active ? "page" : undefined}
              className={cx(
                "inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[15px] font-semibold",
                tab.key === active ? "border-brand-600 text-brand-800" : "border-transparent text-stone-600 hover:text-stone-900",
              )}
            >
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span className="rounded-full bg-brand-100 px-1.5 text-xs font-bold text-brand-800 tabular-nums">{tab.count}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
