import { Radio } from "@/components/animate-ui";
import { ShinyText } from "@/components/react-bits";
import { useVisualEffects } from "@/components/visual-effects";
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { apiCache } from "@/lib/api-cache";
import { formatWhenTime } from "@/lib/format";
import type { ActivityEvent } from "@/lib/types";

export function LiveActivityTicker() {
  const animated = useVisualEffects();
  const [events, setEvents] = useState<ActivityEvent[]>([]);

  useEffect(() => {
    let active = true;
    let release = () => {};
    const load = async () => {
      // Nobody can see a hidden tab; it catches up when it is shown again.
      if (document.hidden) return;
      release();
      // The cached path sends If-None-Match, so an unchanged feed costs a 304.
      const request = apiCache.load<{ events: ActivityEvent[] }>("/api/activity", { force: true });
      release = request.release;
      try {
        const data = await request.promise;
        if (active) setEvents(data.events.slice(0, 5));
      } catch {
        /* API may be unavailable in preview */
      }
    };
    void load();
    const handle = window.setInterval(() => void load(), 120_000);
    const onVisible = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      release();
      window.clearInterval(handle);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (events.length === 0) return null;

  return (
    <div className="rounded-xl border bg-card px-4 py-3" aria-live="polite" aria-label="Recent activity">
      <p data-motion-target="" className="mb-2 flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <Radio className="size-4 text-primary" />
        <span className="bits-live-ping" aria-hidden="true" />
        <ShinyText>Live activity</ShinyText>
      </p>
      <ul className="flex flex-col gap-1.5 overflow-hidden text-sm">
        <AnimatePresence initial={false}>
          {events.map((event) => (
            <motion.li
              key={event.id}
              layout
              initial={animated ? { opacity: 0, y: -8 } : false}
              animate={{ opacity: 1, y: 0 }}
              exit={animated ? { opacity: 0 } : undefined}
              className="shrink-0 truncate leading-5 text-muted-foreground"
            >
              <span className="text-foreground">
                {event.identifier ? `${event.identifier} ` : ""}
                {event.title ?? event.eventType ?? "Activity"}
              </span>
              <span className="mx-1">·</span>
              <span>{formatWhenTime(event.occurredAt)}</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}
