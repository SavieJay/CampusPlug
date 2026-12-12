import { Tabs } from "../Tabs";

export type SupplierTab = "products" | "orders" | "delivery" | "payouts";

/** Tabs for the supplier area. A server component; `todo` puts a count on Orders. */
export function SupplierTabs({ active, todo }: { active: SupplierTab; todo?: number }) {
  return (
    <Tabs
      label="Supplier"
      active={active}
      tabs={[
        { key: "products", href: "/supplier", label: "Products" },
        { key: "orders", href: "/supplier/orders", label: "Orders", count: todo },
        { key: "delivery", href: "/supplier/delivery", label: "Delivery" },
        { key: "payouts", href: "/payouts", label: "Payouts" },
      ]}
    />
  );
}
