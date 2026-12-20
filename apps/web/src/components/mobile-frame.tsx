import { PageHeaderEffects } from "@/components/page-header-effects";
import { GradientText } from "@/components/react-bits";
import { Search, ChevronRight, RefreshCw, ArrowLeft } from "@/components/animate-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { useChrome } from "@/components/mobile-shell";
import type { BreadcrumbItem } from "@/components/page";
import { pullOffset, shouldRefresh } from "@/lib/pull";
import { useRefresh } from "@/lib/refresh";
import { cn } from "@/lib/utils";

export function MobileFrame({
  title,
  description,
  back,
  breadcrumbs,
  currentCrumb,
  children,
}: {
  title: string;
  description?: string;
  back?: boolean;
  breadcrumbs?: BreadcrumbItem[];
  currentCrumb?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const { openSearch } = useChrome();
  const { refresh, refreshing } = useRefresh();
  const scroller = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [pull, setPull] = useState(0);
  const pullRef = useRef(0);
  const startY = useRef<number | null>(null);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    node.scrollTop = 0;
    setCompact(false);
  }, [title]);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;

    function onStart(event: TouchEvent) {
      startY.current = event.touches[0]?.clientY ?? null;
    }
    function onMove(event: TouchEvent) {
      if (startY.current == null) return;
      const current = event.touches[0]?.clientY ?? startY.current;
      const offset = pullOffset(current - startY.current, node?.scrollTop ?? 0);
      if (offset > 0) event.preventDefault();
      pullRef.current = offset;
      setPull(offset);
    }
    function onEnd() {
      const offset = pullRef.current;
      startY.current = null;
      pullRef.current = 0;
      setPull(0);
      if (shouldRefresh(offset)) refresh();
    }

    node.addEventListener("touchstart", onStart, { passive: true });
    node.addEventListener("touchmove", onMove, { passive: false });
    node.addEventListener("touchend", onEnd);
    return () => {
      node.removeEventListener("touchstart", onStart);
      node.removeEventListener("touchmove", onMove);
      node.removeEventListener("touchend", onEnd);
    };
  }, [refresh]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        data-slot="mobile-page-header"
        className="relative isolate flex shrink-0 items-start gap-1 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2"
      >
        <div className="absolute inset-0 -z-10 overflow-hidden">
          <PageHeaderEffects />
        </div>
        {back ? (
          <Button variant="ghost" className="size-11 shrink-0" aria-label="Back" onClick={() => navigate(-1)}>
            <ArrowLeft className="size-5" />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          {breadcrumbs && breadcrumbs.length > 0 ? (
            <nav aria-label="Breadcrumb" className="mb-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {breadcrumbs.map((crumb) => (
                <span key={crumb.to} className="inline-flex items-center gap-1">
                  <Link
                    to={crumb.to}
                    className="rounded px-1 py-0.5 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {crumb.label}
                  </Link>
                  <ChevronRight className="size-3 shrink-0" aria-hidden />
                </span>
              ))}
              {currentCrumb ? <span className="truncate font-medium text-foreground">{currentCrumb}</span> : null}
            </nav>
          ) : null}
          <h1
            className={cn("font-semibold tracking-tight break-words", compact ? "truncate text-base" : "line-clamp-2 text-2xl leading-8")}
          >
            <GradientText>{title}</GradientText>
          </h1>
          {!compact && description ? <p className="mt-1 line-clamp-3 text-sm break-words text-muted-foreground">{description}</p> : null}
        </div>
        <Button variant="ghost" className="size-11 shrink-0" data-testid="search-button" aria-label="Search" onClick={openSearch}>
          <Search className="size-5" size={20} />
        </Button>
        <Button variant="ghost" className="size-11 shrink-0" aria-label="Refresh" disabled={refreshing} onClick={() => refresh()}>
          <RefreshCw className={cn("size-5", refreshing && "motion-safe:animate-spin")} />
        </Button>
      </header>
      <div
        ref={scroller}
        data-testid="mobile-scroller"
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pb-6 [-webkit-overflow-scrolling:touch]"
        onScroll={(event) => setCompact(event.currentTarget.scrollTop > 28)}
      >
        <div style={{ height: pull }} className="overflow-hidden text-center text-xs text-muted-foreground">
          {pull > 0 ? (shouldRefresh(pull) ? "Release to refresh" : "Pull to refresh") : null}
        </div>
        <div data-slot="mobile-page-body" className="flex min-w-0 flex-col gap-4">
          {children}
        </div>
      </div>
    </div>
  );
}
