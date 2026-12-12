import { ResellerTabs } from "@/components/reseller/ResellerTabs";
import { PageSkeleton } from "@/components/ui";

export default function Loading() {
  return (
    <>
      <ResellerTabs active="catalogue" />
      <PageSkeleton />
    </>
  );
}
