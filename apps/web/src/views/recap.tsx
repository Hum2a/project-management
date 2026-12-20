import { ChevronLeft, ChevronRight, Download } from "@/components/animate-ui";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { toPng } from "html-to-image";
import { motion, AnimatePresence } from "motion/react";
import { AnimatedNumber } from "@/components/animated-number";
import { useVisualEffects } from "@/components/visual-effects";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { agentLabel } from "@/lib/agents";
import { useApi } from "@/lib/api";

interface RecapResponse {
  year: number;
  shipped: number;
  topAgents: { agentKey: string | null; done: number }[];
  busiestDay: { day: string; done: number } | null;
  favoriteHour: { hour: number; done: number } | null;
  biggestProject: { id: string | null; name: string | null; done: number } | null;
  longestStreakDays: number;
}

export function RecapPage() {
  const { year: yearParam } = useParams();
  const navigate = useNavigate();
  const year = Number.parseInt(yearParam ?? String(new Date().getFullYear()), 10);
  const { data, error, loading } = useApi<RecapResponse>(`/api/recap/${year}`);
  const [slide, setSlide] = useState(0);
  const captureRef = useRef<HTMLDivElement>(null);
  const animated = useVisualEffects();

  const slides = data ? buildSlides(data) : [];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") setSlide((index) => Math.min(Math.max(0, slides.length - 1), index + 1));
      if (event.key === "ArrowLeft") setSlide((index) => Math.max(0, index - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slides.length]);

  if (loading) return <PageSkeleton />;
  if (error || !data)
    return (
      <Page title="Recap">
        <ErrorState message={error ?? "No recap data"} />
      </Page>
    );

  const current = slides[slide] ?? slides[0];

  async function exportSlide() {
    if (!captureRef.current) return;
    const dataUrl = await toPng(captureRef.current, { pixelRatio: 2 });
    const anchor = document.createElement("a");
    anchor.href = dataUrl;
    anchor.download = `recap-${year}-slide-${slide + 1}.png`;
    anchor.click();
  }

  return (
    <Page
      title={`${data.year} recap`}
      description="Step through highlights from your synced archive. Use arrow keys or buttons to navigate."
      actions={
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSlide(0);
              navigate(`/recap/${data.year - 1}`);
            }}
          >
            {data.year - 1}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void exportSlide()}>
            <Download className="size-3.5" />
            Export slide
          </Button>
        </div>
      }
    >
      <div
        ref={captureRef}
        className="surface-card relative overflow-hidden rounded-2xl border bg-gradient-to-br from-primary/12 via-card to-chart-2/12 p-8 sm:p-10"
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={current?.title}
            initial={animated ? { opacity: 0, x: 24 } : false}
            animate={{ opacity: 1, x: 0 }}
            exit={animated ? { opacity: 0, x: -24 } : undefined}
            className="flex min-h-56 flex-col justify-center gap-3"
          >
            <p className="text-xs font-medium tracking-wider uppercase text-muted-foreground tabular-nums">
              Slide {slide + 1} of {slides.length}
            </p>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">{current?.title}</h2>
            <p className="max-w-xl text-base text-muted-foreground sm:text-lg">{current?.body}</p>
            {typeof current?.value === "number" ? (
              <p className="mt-2 text-5xl font-semibold tracking-tight tabular-nums sm:text-6xl">
                <AnimatedNumber value={current.value} />
              </p>
            ) : null}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={slide <= 0} onClick={() => setSlide((index) => Math.max(0, index - 1))}>
            <ChevronLeft className="size-4" />
            Previous
          </Button>
          <Button
            size="sm"
            disabled={slide >= slides.length - 1}
            onClick={() => setSlide((index) => Math.min(slides.length - 1, index + 1))}
          >
            Next
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Recap slides">
          {slides.map((item, index) => (
            <button
              key={item.title}
              type="button"
              aria-label={`Slide ${index + 1}: ${item.title}`}
              aria-selected={index === slide}
              onClick={() => setSlide(index)}
              className={`h-2 rounded-full transition-all ${
                index === slide ? "w-6 bg-primary" : "w-2 bg-muted-foreground/30 hover:bg-muted-foreground/60"
              }`}
            />
          ))}
        </div>
      </div>
    </Page>
  );
}

function buildSlides(data: RecapResponse) {
  const top = data.topAgents[0];
  return [
    { title: `${data.year} in review`, body: "Issues completed in the archive.", value: data.shipped },
    {
      title: "Top agent",
      body: top?.agentKey ? agentLabel(top.agentKey) : "No attributed completions yet.",
      value: top?.done ?? 0,
    },
    {
      title: "Busiest day",
      body: data.busiestDay ? `${data.busiestDay.day} with ${data.busiestDay.done} completions.` : "Not enough data yet.",
    },
    {
      title: "Favorite hour",
      body: data.favoriteHour ? `${data.favoriteHour.hour}:00 local — ${data.favoriteHour.done} completions.` : "Not enough data yet.",
    },
    {
      title: "Biggest project",
      body: data.biggestProject?.name ? `${data.biggestProject.name} (${data.biggestProject.done} done).` : "No project attribution yet.",
    },
    { title: "Longest streak", body: "Consecutive days with a completion.", value: data.longestStreakDays },
  ];
}
