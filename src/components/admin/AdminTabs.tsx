import { Tabs } from "../Tabs";

export type AdminTab = "overview" | "disputes" | "refunds" | "moderation" | "verification" | "users" | "campuses" | "settings" | "payouts";

/** Tabs for the admin area; counts are the queues waiting for someone. */
export function AdminTabs({ active, counts = {} }: { active: AdminTab; counts?: Partial<Record<AdminTab, number>> }) {
  return (
    <Tabs
      label="Admin"
      active={active}
      tabs={[
        { key: "overview", href: "/admin", label: "Overview" },
        { key: "disputes", href: "/admin/disputes", label: "Disputes", count: counts.disputes },
        { key: "refunds", href: "/admin/refunds", label: "Refunds", count: counts.refunds },
        { key: "moderation", href: "/admin/moderation", label: "Moderation", count: counts.moderation },
        { key: "verification", href: "/admin/verification", label: "Verification", count: counts.verification },
        { key: "payouts", href: "/admin/payouts", label: "Payouts", count: counts.payouts },
        { key: "users", href: "/admin/users", label: "Users" },
        { key: "campuses", href: "/admin/campuses", label: "Campuses" },
        { key: "settings", href: "/admin/settings", label: "Settings" },
      ]}
    />
  );
}
