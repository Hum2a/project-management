import { useEffect, useState } from "react";
import { readColorblindCharts } from "@/lib/theme-preferences";

export function useColorblindCharts(): boolean {
  const [enabled, setEnabled] = useState(readColorblindCharts);

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setEnabled(root.dataset.colorblindCharts === "on");
    });
    observer.observe(root, { attributes: true, attributeFilter: ["data-colorblind-charts"] });
    return () => observer.disconnect();
  }, []);

  return enabled;
}