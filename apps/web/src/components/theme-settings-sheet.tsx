import { Sun, Moon, Sparkles, Palette } from "@/components/animate-ui";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import {
  ACCENT_OPTIONS,
  readAccent,
  readDensity,
  readColorblindCharts,
  readOverseerNav,
  readPageEffectsEnabled,
  setAccent,
  setColorblindCharts,
  setDensity,
  setOverseerNav,
  setPageEffectsEnabled,
  type AccentId,
  type Density,
} from "@/lib/theme-preferences";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

export function ThemeSettingsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { theme, setTheme } = useTheme();
  const [density, setDensityState] = useState<Density>("comfortable");
  const [accent, setAccentState] = useState<AccentId>("violet");
  const [pageEffects, setPageEffectsState] = useState(true);
  const [colorblindCharts, setColorblindChartsState] = useState(false);
  const [overseerNav, setOverseerNavState] = useState(true);

  useEffect(() => {
    if (!open) return;
    setDensityState(readDensity());
    setAccentState(readAccent());
    setPageEffectsState(readPageEffectsEnabled());
    setColorblindChartsState(readColorblindCharts());
    setOverseerNavState(readOverseerNav());
  }, [open]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Appearance</SheetTitle>
          <SheetDescription>Theme, density, and accent colour are saved in this browser.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto px-4 pb-6">
          <div className="flex flex-col gap-2">
            <Label>Color mode</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={theme ?? "dark"}
              onValueChange={(value) => value && setTheme(value)}
            >
              <ToggleGroupItem value="light" aria-label="Light theme">
                <Sun /> Light
              </ToggleGroupItem>
              <ToggleGroupItem value="dark" aria-label="Dark theme">
                <Moon /> Dark
              </ToggleGroupItem>
              <ToggleGroupItem value="system" aria-label="System theme">
                System
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Density</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={density}
              onValueChange={(value) => {
                if (value !== "comfortable" && value !== "compact") return;
                setDensityState(value);
                setDensity(value);
              }}
            >
              <ToggleGroupItem value="comfortable">Comfortable</ToggleGroupItem>
              <ToggleGroupItem value="compact">Compact</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex flex-col gap-2">
            <Label><Palette /> Accent</Label>
            <div className="flex flex-wrap gap-2">
              {ACCENT_OPTIONS.map((option) => (
                <Button
                  key={option.id}
                  type="button"
                  size="sm"
                  variant={accent === option.id ? "default" : "outline"}
                  aria-pressed={accent === option.id}
                  onClick={() => {
                    setAccentState(option.id);
                    setAccent(option.id);
                  }}
                >
                  <span
                    className={cn("mr-2 inline-block size-2.5 rounded-full")}
                    style={{ background: `oklch(0.55 0.14 ${ACCENT_OPTIONS.find((row) => row.id === option.id)?.hue ?? 265})` }}
                    aria-hidden
                  />
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Charts</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={colorblindCharts ? "on" : "off"}
              onValueChange={(value) => {
                const enabled = value === "on";
                setColorblindChartsState(enabled);
                setColorblindCharts(enabled);
              }}
            >
              <ToggleGroupItem value="off">Default palette</ToggleGroupItem>
              <ToggleGroupItem value="on">Color-blind safe</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Navigation</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={overseerNav ? "overseer" : "all"}
              onValueChange={(value) => {
                if (value !== "overseer" && value !== "all") return;
                const enabled = value === "overseer";
                setOverseerNavState(enabled);
                setOverseerNav(enabled);
              }}
            >
              <ToggleGroupItem value="overseer">Overseer</ToggleGroupItem>
              <ToggleGroupItem value="all">All groups</ToggleGroupItem>
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              Pins human work first and collapses Insights, System, and Fun.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label><Sparkles /> Page effects</Label>
            <p className="text-xs text-muted-foreground">Animated icons, header waves, card highlights and click effects. Respects reduced motion.</p>
            <ToggleGroup
              type="single"
              variant="outline"
              value={pageEffects ? "on" : "off"}
              onValueChange={(value) => {
                const enabled = value === "on";
                setPageEffectsState(enabled);
                setPageEffectsEnabled(enabled);
              }}
            >
              <ToggleGroupItem value="on">On</ToggleGroupItem>
              <ToggleGroupItem value="off">Off</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}