import { Radio } from "@/components/animate-ui";
import { ShinyText } from "@/components/react-bits";
import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { api } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";
import type { ActivityEvent } from "@/lib/types";

export function LiveActivityTicker() {
  const reduced = useReducedMotion();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await api<{ events: ActivityEvent[] }>("/api/activity");
        if (!active) return;
        const fresh = data.events.filter((event) => !seen.current.has(event.id));
        for (const event of data.events.slice(0, 12)) seen.current.add(event.id);
        if (fresh.length > 0) setEvents((current) => [...fresh, ...current].slice(0, 5));
        else setEvents(data.events.slice(0, 5));
      } catch {
        /* API may be unavailable in preview */
      }
    };
    void load();
    const handle = window.setInterval(() => void load(), 25_000);
    return () => {
      active = false;
      window.clearInterval(handle);
    };
  }, []);

  if (events.length === 0) return null;

  return (
    <div className="rounded-xl border bg-card px-4 py-3" aria-live="polite" aria-label="Recent activity">
      <p data-motion-target="" className="mb-2 flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase"><Radio className="size-4 text-primary" /><ShinyText>Live activity</ShinyText></p>
      <ul className="flex flex-col gap-1.5 overflow-hidden text-sm">
        <AnimatePresence initial={false}>
          {events.map((event) => (
            <motion.li
              key={event.id}
              layout
              initial={reduced ? false : { opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0 }}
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