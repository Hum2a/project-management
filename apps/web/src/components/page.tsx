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
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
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
        className="relative mx-auto flex w-full max-w-[var(--page-max-width)] flex-col p-4 md:p-[var(--page-padding)]"
        style={{ gap: "var(--layout-gap)" }}
      >
        <header data-slot="page-header" className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-border/60 pb-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-xl leading-7 font-semibold tracking-tight text-balance">{title}</h1>
            {description ? (
              <p className="max-w-2xl text-sm leading-5 text-muted-foreground">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
        <div data-slot="page-body" className="flex min-w-0 flex-col" style={{ gap: "var(--layout-gap)" }}>
          {children}
        </div>
      </div>
    </div>
  );
}
