import { useEffect, useState } from "react";
import { layoutMode, type LayoutMode } from "@/lib/layout";

function readMode(): LayoutMode {
  return layoutMode(window.innerWidth, window.matchMedia("(pointer: coarse)").matches);
}

export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(readMode);

  useEffect(() => {
    const update = () => setMode(readMode());
    const queries = [
      window.matchMedia("(max-width: 767px)"),
      window.matchMedia("(max-width: 1023px)"),
      window.matchMedia("(pointer: coarse)"),
    ];
    for (const query of queries) query.addEventListener("change", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      for (const query of queries) query.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return mode;
}
