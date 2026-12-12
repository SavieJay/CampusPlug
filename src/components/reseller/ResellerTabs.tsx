import { Tabs } from "../Tabs";

export type ResellerTab = "store" | "orders" | "catalogue" | "settings" | "payouts";

const TABS = [
  { key: "store", href: "/reseller", label: "My store" },
  { key: "orders", href: "/reseller/orders", label: "Orders" },
  { key: "catalogue", href: "/reseller/catalogue", label: "Find products" },
  { key: "payouts", href: "/payouts", label: "Payouts" },
  { key: "settings", href: "/reseller/settings", label: "Settings" },
];

/** Tabs for the reseller area. A server component (no client JS); each page says which tab it is. */
export function ResellerTabs({ active }: { active: ResellerTab }) {
  return <Tabs label="Reseller" tabs={TABS} active={active} />;
}
