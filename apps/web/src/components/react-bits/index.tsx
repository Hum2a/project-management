// Adapted from React Bits, David Haz. See public/react-bits-license.txt.
import { useEffect, useRef, type ReactNode, type PointerEvent } from "react";
import { useVisualEffects } from "@/components/visual-effects";

export function ShinyText({ children }: { children: ReactNode }) {
  return <span className="bits-shine">{children}</span>;
}

export function GradientText({ children }: { children: ReactNode }) {
  return <span className="bits-gradient">{children}</span>;
}

// The shadcn Card supplies the surface. Writing the spotlight position to the
// element keeps pointer movement out of React and avoids re-rendering charts.
export function spotlight(e: PointerEvent<HTMLDivElement>) {
  if (
    e.pointerType !== "mouse" ||
    document.documentElement.dataset.pageEffects === "off" ||
    document.documentElement.dataset.reducedMotion === "true"
  )
    return;
  const card = e.currentTarget;
  const rect = card.getBoundingClientRect();
  card.style.setProperty("--spot-x", e.clientX - rect.left + "px");
  card.style.setProperty("--spot-y", e.clientY - rect.top + "px");
}

// ClickSpark uses one short-lived burst, rather than an always-running canvas.
export function ClickSpark() {
  const ref = useRef<HTMLCanvasElement>(null);
  const enabled = useVisualEffects();
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !enabled) return;
    let frame = 0;
    function burst(event: MouseEvent) {
      if (
        !(event.target instanceof Element) ||
        !event.detail ||
        !event.target.closest(
          "button[aria-pressed], [data-spark], [data-slot=tabs-trigger], [data-slot=toggle-group-item], [data-slot=filter-chip], [data-slot=button][data-variant=default], [aria-current=page][data-slot=filter-chip]",
        )
      )
        return;
      const node = ref.current;
      if (!node || !ctx) return;
      node.style.left = event.clientX - 40 + "px";
      node.style.top = event.clientY - 40 + "px";
      const color = getComputedStyle(node).color;
      const start = performance.now();
      cancelAnimationFrame(frame);
      const draw = (now: number) => {
        const t = Math.min(1, (now - start) / 380);
        const eased = t * (2 - t);
        ctx.clearRect(0, 0, 160, 160);
        if (t >= 1) return;
        ctx.lineWidth = 3;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        for (let i = 0; i < 9; i++) {
          const angle = (i * 2 * Math.PI) / 9;
          const distance = 14 + eased * 46;
          const end = distance + 14 * (1 - eased);
          ctx.moveTo(80 + distance * Math.cos(angle), 80 + distance * Math.sin(angle));
          ctx.lineTo(80 + end * Math.cos(angle), 80 + end * Math.sin(angle));
        }
        ctx.stroke();
        frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    }
    document.addEventListener("click", burst, true);
    return () => {
      document.removeEventListener("click", burst, true);
      cancelAnimationFrame(frame);
    };
  }, [enabled]);
  return enabled ? (
    <canvas aria-hidden className="pointer-events-none fixed -top-24 z-[100] size-20 text-primary" ref={ref} width={160} height={160} />
  ) : null;
}

// A stable, mirrored PixelCard motif for each project, including projects
// without an uploaded image. The same ID always produces the same tile.
export function projectSeed(id: string) {
  let seed = 2166136261;
  for (const char of id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return seed >>> 0;
}

export function PixelMark({ id }: { id: string }) {
  const seed = projectSeed(id);
  return (
    <svg viewBox="0 0 32 32" className="bits-pixel size-8 shrink-0 rounded-lg" aria-hidden>
      {Array.from({ length: 25 }, (_, i) => {
        const col = i % 5;
        const row = Math.floor(i / 5);
        const bit = row * 3 + Math.min(col, 4 - col);
        const on = (seed >>> bit) & 1;
        return (
          <rect
            key={i}
            x={4 + 5 * col}
            y={4 + 5 * row}
            width="4"
            height="4"
            rx="1"
            fill="currentColor"
            opacity={on ? 1 : 0.13}
            style={{ animationDelay: (row + col) * 28 + "ms" }}
          />
        );
      })}
    </svg>
  );
}
