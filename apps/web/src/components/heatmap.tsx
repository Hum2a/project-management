import { useEffect, useMemo, useRef, useState } from "react";

function londonToday(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function shiftDay(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekday(iso: string): number {
  return new Date(`${iso}T12:00:00.000Z`).getUTCDay();
}

export function Heatmap({
  cells,
  windowWeeks,
  onDayClick,
}: {
  cells: { date: string; count: number }[];
  windowWeeks?: number;
  onDayClick?: (date: string) => void;
}) {
  const { weeks, max } = useMemo(() => {
    const counts = new Map(cells.map((cell) => [cell.date, cell.count]));
    const end = londonToday();
    let cursor = shiftDay(end, -weekday(end) - 52 * 7);
    const columns: { date: string; count: number }[][] = [];
    while (cursor <= end) {
      const week: { date: string; count: number }[] = [];
      for (let day = 0; day < 7; day += 1) {
        week.push({ date: cursor, count: counts.get(cursor) ?? 0 });
        cursor = shiftDay(cursor, 1);
      }
      columns.push(week);
    }
    const peak = Math.max(1, ...columns.flat().map((cell) => cell.count));
    return { weeks: columns, max: peak };
  }, [cells]);

  const flat = weeks.flat();
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [weeks.length]);
  useEffect(() => {
    const node = scroller.current;
    if (!node || !windowWeeks) return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, [windowWeeks]);
  const cellPx = windowWeeks && width > 0 ? Math.max(8, Math.floor((width - (windowWeeks - 1) * 2) / windowWeeks)) : undefined;

  return (
    <div className="flex flex-col gap-2">
      <table className="sr-only">
        <caption>Activity counts by day for the last year</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Completions</th>
          </tr>
        </thead>
        <tbody>
          {flat.filter((cell) => cell.count > 0).map((cell) => (
            <tr key={cell.date}>
              <td>{cell.date}</td>
              <td>{cell.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div ref={scroller} data-testid={windowWeeks ? "heatmap" : undefined} className="overflow-x-auto">
        <div className="bits-heatmap flex w-max gap-0.5" role="img" aria-hidden>
          {weeks.map((week, weekIndex) => (
            <div key={week[0]?.date ?? weekIndex} className="flex flex-col gap-0.5">
              {week.map((cell) =>
                windowWeeks || onDayClick ? (
                  <button
                    key={cell.date}
                    type="button"
                    title={`${cell.date}: ${cell.count}`}
                    aria-label={`${cell.date}: ${cell.count}`}
                    className="rounded-[2px]"
                    style={{ width: cellPx ?? 10, height: cellPx ?? 10, background: heatColor(cell.count, max) }}
                    onClick={() => (onDayClick ? onDayClick(cell.date) : setPicked(`${cell.date}: ${cell.count}`))}
                  />
                ) : (
                  <span
                    key={cell.date}
                    title={`${cell.date}: ${cell.count}`}
                    className="size-2.5 rounded-[2px]"
                    style={{ background: heatColor(cell.count, max) }}
                  />
                ),
              )}
            </div>
          ))}
        </div>
      </div>
      {windowWeeks ? (
        <p className="text-[11px] text-muted-foreground">{picked ?? `Last year · ${windowWeeks} weeks across, swipe for the rest`}</p>
      ) : null}
      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <span>Less</span>
        {[0, 0.25, 0.5, 0.75, 1].map((level) => (
          <span key={level} className="size-2.5 rounded-[2px]" style={{ background: heatColor(level * max, max) }} />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}

function heatColor(count: number, max: number): string {
  if (count <= 0) return "var(--muted)";
  const level = Math.min(1, count / max);
  return `color-mix(in oklch, var(--chart-2) ${Math.round(25 + level * 75)}%, var(--muted))`;
}
