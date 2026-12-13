export type LayoutMode = "mobile" | "desktop";

export function layoutMode(width: number, pointerCoarse: boolean): LayoutMode {
  if (width < 768 || (pointerCoarse && width < 1024)) return "mobile";
  return "desktop";
}
