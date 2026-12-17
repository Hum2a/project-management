import { routeIcon } from "@/lib/nav-config";
import { GradientText } from "@/components/react-bits";
import { ChevronRight } from "@/components/animate-ui";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { MobileFrame } from "@/components/mobile-frame";
import { PageHeaderEffects } from "@/components/page-header-effects";
import { useLayoutMode } from "@/hooks/use-layout";

export interface BreadcrumbItem {
  label: string;
  to: string;
}

export function Page({
  title,
  description,
  actions,
  breadcrumbs,
  currentCrumb,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  currentCrumb?: string;
  children: ReactNode;
}) {
  const mode = useLayoutMode();
  const { pathname } = useLocation();
  const Icon = routeIcon(pathname);
  if (mode === "mobile") {
    const depth = pathname.split("/").filter(Boolean).length;
    return (
      <MobileFrame title={title} description={description} back={depth > 1} breadcrumbs={breadcrumbs} currentCrumb={currentCrumb}>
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
            {breadcrumbs && breadcrumbs.length > 0 ? (
              <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                {breadcrumbs.map((crumb) => (
                  <span key={crumb.to} className="inline-flex items-center gap-1">
                    <Link
                      to={crumb.to}
                      className="rounded px-1 py-0.5 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {crumb.label}
                    </Link>
                    <ChevronRight className="size-3.5 shrink-0" aria-hidden />
                  </span>
                ))}
                {currentCrumb ? <span className="truncate font-medium text-foreground">{currentCrumb}</span> : null}
              </nav>
            ) : null}
            <h1 data-motion-target="" className="flex w-fit max-w-full items-center gap-2.5 text-xl leading-7 font-semibold tracking-tight text-balance">
              <span className="bits-route-icon"><Icon className="size-5" /></span>
              <GradientText>{title}</GradientText>
            </h1>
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
