"use client"

import * as React from "react"
import { Collapsible as CollapsiblePrimitive } from "radix-ui"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ChevronDown } from "@/components/animate-ui"

/**
 * Persisted open/closed state for cards, sections and panels.
 * Keys are scoped to the current pathname so the same card keeps its
 * collapsed state across reloads without leaking between pages.
 */
export function useCollapsibleState(key?: string, defaultOpen = true) {
  const fallbackId = React.useId()
  const storageKey = React.useMemo(() => {
    const scope = typeof window !== "undefined" ? window.location.pathname : ""
    return `pm-collapsed:${scope}:${key ?? fallbackId}`
  }, [key, fallbackId])
  const [open, setOpen] = React.useState(() => {
    try {
      const stored = localStorage.getItem(storageKey)
      if (stored === "0") return false
      if (stored === "1") return true
    } catch {
      /* storage unavailable */
    }
    return defaultOpen
  })
  const update = React.useCallback(
    (next: boolean) => {
      setOpen(next)
      try {
        localStorage.setItem(storageKey, next ? "1" : "0")
      } catch {
        /* storage unavailable */
      }
    },
    [storageKey],
  )
  return [open, update] as const
}

function Collapsible(props: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  return <CollapsiblePrimitive.Root {...props} />
}

function CollapsibleTrigger(props: React.ComponentProps<typeof CollapsiblePrimitive.Trigger>) {
  return <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props} />
}

function CollapsibleContent({
  className,
  innerClassName,
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Content> & { innerClassName?: string }) {
  return (
    <CollapsiblePrimitive.Content
      forceMount
      data-slot="collapsible-content"
      className={cn("bits-collapse grid", className)}
      {...props}
    >
      <div className={cn("min-h-0 overflow-hidden", innerClassName)}>{children}</div>
    </CollapsiblePrimitive.Content>
  )
}

/** Accessible chevron toggle; Radix supplies aria-expanded/controls and keyboard handling. */
function CollapseToggle({
  open,
  label,
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button> & { open: boolean; label?: string }) {
  const action = open ? "Collapse" : "Expand"
  return (
    <CollapsibleTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-collapse-trigger=""
        aria-label={`${action} ${label ?? "section"}`}
        title={action}
        className={cn("z-20 shrink-0 rounded-md text-muted-foreground hover:text-foreground", className)}
        onClick={(event) => {
          event.stopPropagation()
          onClick?.(event)
        }}
        {...props}
      >
        <ChevronDown className="size-3.5" />
      </Button>
    </CollapsibleTrigger>
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent, CollapseToggle }
