import type { ReactNode } from "react";
import { PageHeaderEffects } from "@/components/page-header-effects";

export function Page({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div data-slot="page" className="relative flex min-h-0 flex-1 flex-col">
      <div data-slot="page-effects" className="pointer-events-none absolute inset-0">
        <PageHeaderEffects />
      </div>
      <div
        className="relative flex flex-col p-4 md:p-[var(--page-padding)]"
        style={{ gap: "var(--layout-gap)" }}
      >
        <header data-slot="page-header" className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
            {description ? <p className="max-w-2xl text-muted-foreground">{description}</p> : null}
          </div>
          {actions}
        </header>
        <div data-slot="page-body" className="flex flex-col" style={{ gap: "var(--layout-gap)" }}>
          {children}
        </div>
      </div>
    </div>
  );
}
