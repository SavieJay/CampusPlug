import { Skeleton } from "@/components/ui";

export default function Loading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="aspect-square w-full" />
      <Skeleton className="h-7 w-3/4" />
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-32" />
    </div>
  );
}
