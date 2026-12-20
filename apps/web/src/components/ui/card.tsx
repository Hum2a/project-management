import * as React from "react"
import { cn } from "@/lib/utils"
import { CollapseToggle, Collapsible, CollapsibleContent, useCollapsibleState } from "@/components/ui/collapsible"

type CardContextValue = {
  collapsible: boolean
  reserve: string
}

const CardContext = React.createContext<CardContextValue>({ collapsible: false, reserve: "2.5rem" })

type CardProps = React.ComponentProps<"div"> & {
  size?: "default" | "sm"
  /** Every card is collapsible by default; opt out for non-content surfaces. */
  collapsible?: boolean
  defaultOpen?: boolean
  collapseKey?: string
  collapseLabel?: string
  /** Space reserved at the header's right edge for extra sibling actions (e.g. pin + toggle). */
  collapseReserve?: string
  /** Rendered above the collapse content and toggle, e.g. a stretched link overlay. */
  overlay?: React.ReactNode
}

function Card({
  className,
  size = "default",
  children,
  collapsible = true,
  defaultOpen = true,
  collapseKey,
  collapseLabel,
  collapseReserve,
  overlay,
  style,
  ...props
}: CardProps) {
  const items = React.Children.toArray(children)
  const isHeader = (child: React.ReactNode) => React.isValidElement(child) && child.type === CardHeader
  const headers = items.filter(isHeader)
  const body = items.filter((child) => !isHeader(child))
  const canCollapse = collapsible && body.length > 0
  const [open, setOpen] = useCollapsibleState(canCollapse ? collapseKey : undefined, defaultOpen)
  const reserve = collapseReserve ?? "2.5rem"
  const hasHeader = headers.length > 0
  const fallbackLabel = collapseLabel ?? "Details"
  const toggleLabel = collapseLabel ?? "card"

  return (
    <CardContext.Provider value={{ collapsible: canCollapse, reserve }}>
      <Collapsible asChild open={open} onOpenChange={setOpen}>
        <div
          data-slot="card"
          data-size={size}
          data-collapsible={canCollapse ? "true" : undefined}
          style={style}
          className={cn(
            "surface-card group/card relative flex flex-col overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-border/80 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
            open || !canCollapse ? "gap-(--card-spacing)" : "gap-0",
            canCollapse && "data-[state=closed]:min-h-10",
            className,
          )}
          {...props}
        >
          {headers}
          {!hasHeader && canCollapse ? (
            <div
              data-slot="card-fallback-header"
              className="flex min-w-0 items-center justify-between gap-2 px-(--card-spacing)"
            >
              {open ? (
                <span className="min-w-0 flex-1" />
              ) : (
                <span className="min-w-0 flex-1 truncate text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {fallbackLabel}
                </span>
              )}
              <CollapseToggle open={open} label={fallbackLabel} />
            </div>
          ) : null}
          {body.length > 0 ? (
            canCollapse ? (
              <CollapsibleContent
                inert={!open}
                aria-hidden={!open}
                innerClassName={cn("flex flex-col gap-(--card-spacing)", !open && "pointer-events-none select-none")}
              >
                {body}
              </CollapsibleContent>
            ) : (
              body
            )
          ) : null}
          {overlay}
          {hasHeader && canCollapse ? (
            <CollapseToggle
              open={open}
              label={toggleLabel}
              className="absolute top-1.5 right-1.5"
            />
          ) : null}
        </div>
      </Collapsible>
    </CardContext.Provider>
  )
}

function CardHeader({
  className,
  style,
  ...props
}: React.ComponentProps<"div">) {
  const context = React.useContext(CardContext)
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid grid-cols-[minmax(0,1fr)] auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[minmax(0,1fr)_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
        className,
      )}
      style={context.collapsible ? { ...style, paddingRight: context.reserve } : style}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "text-base leading-snug font-semibold tracking-tight group-data-[size=sm]/card:text-sm",
        className,
      )}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm leading-5 text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className,
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-(--card-spacing)", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center rounded-b-xl border-t bg-muted/50 p-(--card-spacing)",
        className,
      )}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
