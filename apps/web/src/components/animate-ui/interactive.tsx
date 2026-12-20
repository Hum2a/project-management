import { useEffect, useRef, useState, type ComponentType, type Ref } from "react";
import { useVisualEffects } from "@/components/visual-effects";

type Props = {
  size?: number;
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
  strokeWidth?: number;
  color?: string;
  fill?: string;
};
type Glyph = ComponentType<Props & { animate?: boolean; ref?: Ref<SVGSVGElement>; completeOnStop?: boolean }>;

// shadcn controls disable pointer events on child SVGs. Use the actual hit target
// for mouse, keyboard and touch without adding a wrapper inside Radix slots.
export function interactive(Icon: Glyph) {
  return function InteractiveIcon(props: Props) {
    const ref = useRef<SVGSVGElement>(null);
    const enabled = useVisualEffects();
    const [active, setActive] = useState(false);
    useEffect(() => {
      const svg = ref.current;
      if (!svg || !enabled) {
        setActive(false);
        return;
      }
      const target =
        svg.closest(
          "button, a, [role=option], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [data-motion-target]",
        ) ?? svg;
      const start = () => setActive(true);
      const stop = () => setActive(false);
      const events = { pointerenter: start, pointerleave: stop, pointercancel: stop, focusin: start, focusout: stop };
      for (const [name, handler] of Object.entries(events)) target.addEventListener(name, handler);
      return () => {
        for (const [name, handler] of Object.entries(events)) target.removeEventListener(name, handler);
      };
    }, [enabled]);
    return <Icon ref={ref} size={16} aria-hidden={true} data-motion-icon="" {...props} animate={enabled && active} completeOnStop />;
  };
}
