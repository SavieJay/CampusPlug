import type { Metadata } from "next";
import { Card } from "@/components/ui";
import { PROHIBITED_ITEMS } from "@/lib/legal";

export const metadata: Metadata = { title: "Prohibited items" };

export default function ProhibitedItemsPage() {
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold">Prohibited items</h1>
        <p className="mt-1 text-[15px] text-stone-600">
          These can&apos;t be listed or shared on CampusPlug. Listings that break these rules are removed, and accounts can be
          suspended. Use the Report button on any product or store to flag a problem.
        </p>
      </header>
      <ul className="space-y-3">
        {PROHIBITED_ITEMS.map((item) => (
          <li key={item.title}>
            <Card>
              <h2 className="font-semibold">{item.title}</h2>
              <p className="mt-1 text-sm text-stone-600">{item.examples}</p>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
