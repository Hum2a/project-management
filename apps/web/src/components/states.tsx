import type { ReactNode } from "react";
import { Link } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

export function PageSkeleton() {
  return (
    <div
      className="mx-auto flex w-full max-w-[var(--page-max-width)] flex-col p-4 md:p-[var(--page-padding)]"
      style={{ gap: "var(--layout-gap)" }}
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <Empty className="min-h-48 border">
      <EmptyHeader>
        <EmptyTitle>Could not load this view</EmptyTitle>
        <EmptyDescription>{message}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function EmptyState({
  title,
  description,
  action,
  help,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  help?: string;
}) {
  return (
    <Empty className="min-h-48 border">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
      {help ? (
        <Link to={`/help${help}`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          What does this mean?
        </Link>
      ) : null}
    </Empty>
  );
}
