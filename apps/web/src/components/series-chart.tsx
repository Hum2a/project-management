import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { ChartDataTable } from "@/components/chart-data-table";
import { useColorblindCharts } from "@/hooks/use-colorblind-charts";

const SERIES_DASHES = ["", "6 4", "2 4", "8 3 2 3"];

export function TrendChart({
  data,
  config,
  className,
}: {
  data: Record<string, string | number>[];
  config: ChartConfig;
  className?: string;
}) {
  const keys = Object.keys(config);
  const colorblind = useColorblindCharts();
  return (
    <ChartContainer config={config} className={className ?? "aspect-auto h-56 w-full"}>
      <ChartDataTable
        caption="Trend chart data"
        columns={["Period", ...keys.map((key) => String(config[key]?.label ?? key))]}
        rows={data.map((row) => [String(row.label ?? ""), ...keys.map((key) => Number(row[key] ?? 0))])}
      />
      <AreaChart data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }} aria-hidden>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis width={28} tickLine={false} axisLine={false} allowDecimals={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        {keys.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
        {keys.map((key, index) => (
          <Area
            key={key}
            dataKey={key}
            type="monotone"
            stroke={`var(--color-${key})`}
            fill={`var(--color-${key})`}
            fillOpacity={0.18}
            strokeWidth={1.5}
            strokeDasharray={colorblind ? SERIES_DASHES[index % SERIES_DASHES.length] : undefined}
            stackId={keys.length > 2 ? "flow" : undefined}
          />
        ))}
      </AreaChart>
    </ChartContainer>
  );
}

export function BucketChart({ data, color = "var(--chart-1)" }: { data: { label: string; count: number }[]; color?: string }) {
  const config = { count: { label: "Issues", color } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-44 w-full">
      <ChartDataTable
        caption="Bar chart data"
        columns={["Label", "Count"]}
        rows={data.map((row) => [row.label, row.count])}
      />
      <BarChart data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }} aria-hidden>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} interval={0} tick={{ fontSize: 11 }} />
        <ChartTooltip content={<ChartTooltipContent hideLabel />} />
        <Bar dataKey="count" fill="var(--color-count)" radius={4} />
      </BarChart>
    </ChartContainer>
  );
}
