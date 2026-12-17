// Adapted from the React Bits "Folder" component by David Haz
// (https://reactbits.dev). Licence: MIT + Commons Clause — see
// public/react-bits-license.txt, which ships with the app. The original's
// back panel, tab, three paper sheets and skew-open front flap are kept;
// sizing, theming and interaction are adapted for the categories organiser
// (PRJ-708): papers carry project names, colour comes from the category,
// and animation honours Appearance → Page effects / reduced motion.
import { useState, type CSSProperties } from "react";
import { useVisualEffects } from "@/components/visual-effects";
import { safeColour } from "@/lib/categories";
import { cn } from "@/lib/utils";

export interface FolderPaper {
  id: string;
  label: string;
}

const PAPER_POSES = [
  { rotate: -7, x: -16, y: -34 },
  { rotate: 2, x: 0, y: -44 },
  { rotate: 8, x: 16, y: -34 },
] as const;

/**
 * Animated folder: hover, focus or `open` lifts the papers out and skews
 * the front flap open, like the React Bits original. Purely presentational —
 * the surrounding card owns clicks, drag targets and actions.
 */
export function Folder({
  colour,
  papers,
  open = false,
  dropActive = false,
  muted = false,
  label,
  className,
}: {
  colour: string;
  papers: FolderPaper[];
  /** Force the open pose (selected folder); hover/focus open it too. */
  open?: boolean;
  /** A dragged project is hovering this folder. */
  dropActive?: boolean;
  muted?: boolean;
  label: string;
  className?: string;
}) {
  const effects = useVisualEffects();
  const [hovered, setHovered] = useState(false);
  const isOpen = open || hovered || dropActive;
  const base = safeColour(colour);
  const transition = effects ? "transition-all duration-300 ease-out" : "transition-none";
  const shown = papers.slice(0, 3);
  const extra = papers.length - shown.length;

  const style = {
    "--folder": base,
    "--folder-dark": `color-mix(in oklch, ${base} 68%, black)`,
    "--folder-light": `color-mix(in oklch, ${base} 72%, white)`,
    "--folder-front": `color-mix(in oklch, ${base} 86%, white)`,
  } as CSSProperties;

  return (
    <div
      role="img"
      aria-label={label}
      style={style}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className={cn(
        "relative mx-auto h-36 w-full max-w-56 select-none",
        muted && "opacity-55 saturate-50",
        dropActive && "scale-[1.04]",
        transition,
        className,
      )}
    >
      {/* Back panel + tab */}
      <div
        aria-hidden
        className={cn("absolute inset-x-2 top-9 bottom-1 rounded-xl shadow-sm", transition)}
        style={{ background: "linear-gradient(160deg, var(--folder-dark), var(--folder))" }}
      >
        <div
          className="absolute -top-2.5 left-0 h-4 w-2/5 rounded-t-lg"
          style={{ background: "var(--folder-dark)" }}
        />
      </div>

      {/* Papers = projects filed inside */}
      {shown.length > 0 ? (
        shown.map((paper, index) => {
          const pose = PAPER_POSES[index]!;
          return (
            <div
              key={paper.id}
              aria-hidden
              title={paper.label}
              className={cn(
                "absolute inset-x-6 top-10 flex h-24 flex-col gap-1.5 overflow-hidden rounded-md border border-black/10 bg-card px-2.5 py-2 shadow-sm dark:border-white/15",
                transition,
              )}
              style={{
                zIndex: index + 1,
                transform: isOpen
                  ? `translate(${pose.x}px, ${pose.y}px) rotate(${pose.rotate}deg)`
                  : `translate(0, ${index * -2}px) rotate(${pose.rotate / 3}deg)`,
              }}
            >
              <span className="truncate text-[11px] leading-tight font-medium text-card-foreground">
                {paper.label}
              </span>
              <span className="h-1 w-4/5 rounded bg-muted" />
              <span className="h-1 w-3/5 rounded bg-muted" />
              <span className="h-1 w-2/3 rounded bg-muted" />
            </div>
          );
        })
      ) : (
        <div
          aria-hidden
          className={cn(
            "absolute inset-x-6 top-10 flex h-24 items-center justify-center rounded-md border border-dashed border-black/15 bg-card/70 px-2 text-center text-[11px] text-muted-foreground dark:border-white/20",
            transition,
          )}
          style={{ zIndex: 1, transform: isOpen ? "translateY(-18px)" : undefined }}
        >
          Empty — drop projects here
        </div>
      )}

      {/* Front flap, skews open like the original */}
      <div
        aria-hidden
        className={cn("absolute inset-x-0 top-16 bottom-0 rounded-xl shadow-md", transition)}
        style={{
          zIndex: 5,
          background:
            "linear-gradient(165deg, var(--folder-light), var(--folder-front) 55%, var(--folder))",
          transformOrigin: "bottom center",
          transform: isOpen
            ? "perspective(600px) rotateX(-24deg) skewX(-4deg) translateY(6px)"
            : "perspective(600px) rotateX(0deg)",
        }}
      >
        <div className="absolute inset-x-4 top-3 h-1.5 rounded-full bg-white/35" />
        {extra > 0 ? (
          <span className="absolute right-3 bottom-2.5 rounded-full bg-black/25 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
            +{extra} more
          </span>
        ) : null}
      </div>

      {dropActive ? (
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-1.5 z-10 rounded-2xl border-2 border-dashed border-primary bg-primary/10"
        />
      ) : null}
    </div>
  );
}
