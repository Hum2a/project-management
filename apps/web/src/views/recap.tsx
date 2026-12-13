import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { toPng } from "html-to-image";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { AnimatedNumber } from "@/components/animated-number";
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
  const reduced = useReducedMotion();

  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Recap"><ErrorState message={error ?? "No recap data"} /></Page>;

  const slides = buildSlides(data);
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
      description="Step through highlights from your synced archive."
      actions={
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => navigate(`/recap/${data.year - 1}`)}>
            {data.year - 1}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void exportSlide()}>
            Export slide
          </Button>
        </div>
      }
    >
      <div ref={captureRef} className="rounded-xl border bg-gradient-to-br from-primary/10 via-card to-chart-2/10 p-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={current?.title}
            initial={reduced ? false : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? undefined : { opacity: 0, x: -24 }}
            className="flex min-h-48 flex-col justify-center gap-3"
          >
            <p className="text-sm text-muted-foreground">
              Slide {slide + 1} of {slides.length}
            </p>
            <h2 className="text-3xl font-semibold tracking-tight">{current?.title}</h2>
            <p className="max-w-xl text-lg text-muted-foreground">{current?.body}</p>
            {typeof current?.value === "number" ? (
              <p className="text-5xl font-semibold tabular-nums">
                <AnimatedNumber value={current.value} />
              </p>
            ) : null}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" disabled={slide <= 0} onClick={() => setSlide((index) => Math.max(0, index - 1))}>
          Previous
        </Button>
        <Button disabled={slide >= slides.length - 1} onClick={() => setSlide((index) => Math.min(slides.length - 1, index + 1))}>
          Next
        </Button>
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