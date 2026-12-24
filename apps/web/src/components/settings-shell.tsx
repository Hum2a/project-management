import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { Activity, KeyRound, Palette, ShieldCheck } from "@/components/animate-ui";
import { Settings, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { CollapseToggle, Collapsible, CollapsibleContent, useCollapsibleState } from "@/components/ui/collapsible";

const TABS = [
  { to: "/settings/profile", label: "Profile", icon: UserRound },
  { to: "/settings/account", label: "Account", icon: Settings },
  { to: "/settings/appearance", label: "Appearance", icon: Palette },
  { to: "/settings/security", label: "Sessions & security", icon: ShieldCheck },
  { to: "/settings/spaces", label: "Private spaces", icon: ShieldCheck },
  { to: "/settings/mcp", label: "MCP keys", icon: KeyRound },
  { to: "/health", label: "Health checks", icon: Activity },
] as const;

export function SettingsNav() {
  const { pathname } = useLocation();
  return (
    <nav
      aria-label="Settings sections"
      className="flex w-full flex-wrap gap-1.5 rounded-xl border border-border/80 bg-card p-1.5 shadow-xs"
    >
      {TABS.map((tab) => {
        const active = pathname === tab.to || pathname.startsWith(`${tab.to}/`);
        const Icon = tab.icon;
        return (
          <Link
            key={tab.to}
            to={tab.to}
            reloadDocument={tab.to === "/settings/spaces"}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function SettingsSection({
  title,
  description,
  action,
  children,
  collapseKey,
  defaultOpen = true,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  collapseKey?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useCollapsibleState(collapseKey ?? `settings:${title}`, defaultOpen);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <section
        data-slot="settings-section"
        className="rounded-xl border border-border bg-card p-4 shadow-xs sm:p-5"
      >
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold tracking-tight">{title}</h2>
            {description && <p className="mt-1 text-sm leading-5 text-muted-foreground">{description}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {action}
            <CollapseToggle open={open} label={title} />
          </div>
        </header>
        <CollapsibleContent inert={!open} aria-hidden={!open} innerClassName="space-y-4 pt-4">
          {children}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
