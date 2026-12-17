import { Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Line, Scatter, ScatterChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { ChartDataTable } from "@/components/chart-data-table";
import { useColorblindCharts } from "@/hooks/use-colorblind-charts";

const SERIES_DASHES = ["", "6 4", "2 4", "8 3 2 3"];

export function TrendChart({
  data,
  config,
  className,
  tooltip = "hover",
  markers = false,
}: {
  data: Record<string, string | number | null>[];
  config: ChartConfig;
  className?: string;
  tooltip?: "hover" | "click";
  markers?: boolean;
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
      <AreaChart accessibilityLayer={false} data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }} aria-hidden>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis width={28} tickLine={false} axisLine={false} allowDecimals={false} />
        <ChartTooltip trigger={tooltip} content={<ChartTooltipContent />} />
        {keys.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
        {keys.map((key, index) => (
          <Area
            key={key}
            dataKey={key}
            type="monotone"
            stroke={`var(--color-${key})`}
            fill={`var(--color-${key})`}
            fillOpacity={0.18}
            strokeWidth={markers ? 2.5 : 1.5}
            strokeDasharray={colorblind ? SERIES_DASHES[index % SERIES_DASHES.length] : undefined}
            dot={markers ? { r: 3, strokeWidth: 0 } : false}
            stackId={keys.length > 2 ? "flow" : undefined}
          />
        ))}
      </AreaChart>
    </ChartContainer>
  );
}

export function BucketChart({
  data,
  color = "var(--chart-1)",
  tooltip = "hover",
  ticks = "all",
}: {
  data: { label: string; count: number }[];
  color?: string;
  tooltip?: "hover" | "click";
  /** Sparse ticks keep long or numerous labels inside a phone-width chart. */
  ticks?: "all" | "sparse";
}) {
  const config = { count: { label: "Issues", color } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-44 w-full">
      <ChartDataTable
        caption="Bar chart data"
        columns={["Label", "Count"]}
        rows={data.map((row) => [row.label, row.count])}
      />
      <BarChart accessibilityLayer={false} data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }} aria-hidden>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          interval={ticks === "sparse" ? "preserveStartEnd" : 0}
          tick={{ fontSize: 11 }}
          tickFormatter={(value: string) => (ticks === "sparse" && value.length > 8 ? `${value.slice(0, 7)}…` : value)}
        />
        <ChartTooltip trigger={tooltip} content={<ChartTooltipContent hideLabel />} />
        <Bar dataKey="count" fill="var(--color-count)" radius={4} />
      </BarChart>
    </ChartContainer>
  );
}

export function StackedBarChart({
  data,
  series,
}: {
  data: Record<string, string | number | null>[];
  series: { key: string; label: string; color: string }[];
}) {
  const config: ChartConfig = { rolling: { label: "4-week average", color: "var(--foreground)" } };
  for (const item of series) config[item.key] = { label: item.label, color: item.color };
  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <ComposedChart accessibilityLayer={false} data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis width={32} tickLine={false} axisLine={false} allowDecimals={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent />} />
        {series.map((item) => (
          <Bar key={item.key} dataKey={item.key} stackId="agents" fill={`var(--color-${item.key})`} />
        ))}
        <Line dataKey="rolling" type="monotone" stroke="var(--color-rolling)" strokeWidth={2} dot={false} connectNulls={false} />
      </ComposedChart>
    </ChartContainer>
  );
}

export function CycleScatter({
  points,
  onOpen,
}: {
  points: { id: string; x: number; y: number }[];
  onOpen: (id: string) => void;
}) {
  const config = { y: { label: "Cycle hours", color: "var(--chart-1)" } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <ScatterChart accessibilityLayer={false} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
        <CartesianGrid />
        <XAxis
          dataKey="x"
          type="number"
          name="Completed"
          domain={["dataMin", "dataMax"]}
          tickFormatter={(value: number) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" })}
        />
        <YAxis dataKey="y" width={36} name="Hours" tickLine={false} axisLine={false} />
        <ChartTooltip cursor={{ strokeDasharray: "3 3" }} content={<ChartTooltipContent />} />
        <Scatter
          data={points}
          fill="var(--color-y)"
          className="cursor-pointer"
          onClick={(item) => {
            const record = item as unknown as { id?: string; payload?: { id?: string } };
            const id = record.payload?.id ?? record.id;
            if (id) onOpen(id);
          }}
        />
      </ScatterChart>
    </ChartContainer>
  );
}

export function TrafficChart({ series, latency, onSelect }: {
  series: { time: string; calls: number; errors: number; p50?: number; p95?: number; p99?: number }[];
  latency: boolean;
  onSelect: (index: number) => void;
}) {
  return (
    <ResponsiveContainer width="100%" height={235}>
      <ComposedChart
        data={series}
        onClick={(state) => {
          const i = Number(state.activeTooltipIndex);
          if (state.activeTooltipIndex == null || !Number.isInteger(i)) return;
          onSelect(i);
        }}
      >
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="time" minTickGap={42} tick={{ fontSize: 11 }} />
        <YAxis width={46} allowDecimals={false} tick={{ fontSize: 11 }} />
        <Tooltip
          contentStyle={{ background: "var(--card)", borderColor: "var(--border)", borderRadius: 8 }}
        />
        {latency ? (
          ["p50", "p95", "p99"].map((k, i) => (
            <Line
              key={k}
              type="linear"
              dataKey={k}
              stroke={["var(--chart-2)", "var(--chart-1)", "var(--chart-5)"][i]}
              dot={false}
              strokeWidth={2}
              isAnimationActive={false}
            />
          ))
        ) : (
          <Bar dataKey="calls" fill="var(--chart-1)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        )}
        {!latency && (
          <Line
            dataKey="errors"
            stroke="var(--chart-5)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
