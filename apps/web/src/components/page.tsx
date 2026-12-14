import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { MobileFrame } from "@/components/mobile-frame";
import { PageHeaderEffects } from "@/components/page-header-effects";
import { useLayoutMode } from "@/hooks/use-layout";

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
  const mode = useLayoutMode();
  const { pathname } = useLocation();
  if (mode === "mobile") {
    const depth = pathname.split("/").filter(Boolean).length;
    return (
      <MobileFrame title={title} description={description} back={depth > 1}>
        {actions ? <div className="mb-3 flex flex-wrap items-center gap-2">{actions}</div> : null}
        {children}
      </MobileFrame>
    );
  }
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
