import { useMemo } from "react";

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function Heatmap({ cells }: { cells: { date: string; count: number }[] }) {
  const { weeks, max } = useMemo(() => {
    const counts = new Map(cells.map((cell) => [cell.date, cell.count]));
    const end = new Date();
    end.setUTCHours(0, 0, 0, 0);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - end.getUTCDay() - 52 * 7);
    const columns: { date: string; count: number }[][] = [];
    const cursor = new Date(start);
    while (cursor <= end) {
      const week: { date: string; count: number }[] = [];
      for (let day = 0; day < 7; day += 1) {
        const key = dayKey(cursor);
        week.push({ date: key, count: counts.get(key) ?? 0 });
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
      columns.push(week);
    }
    const peak = Math.max(1, ...columns.flat().map((cell) => cell.count));
    return { weeks: columns, max: peak };
  }, [cells]);

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <div className="flex gap-0.5" role="img" aria-label="Activity over the last year">
          {weeks.map((week, weekIndex) => (
            <div key={week[0]?.date ?? weekIndex} className="flex flex-col gap-0.5">
              {week.map((cell) => (
                <span
                  key={cell.date}
                  title={`${cell.date}: ${cell.count}`}
                  className="size-2.5 rounded-[2px]"
                  style={{ background: heatColor(cell.count, max) }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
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
