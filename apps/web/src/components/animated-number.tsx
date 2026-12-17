import { useEffect, useRef } from "react";
import { motion, useInView, useMotionValue, useSpring, useTransform } from "motion/react";
import { useVisualEffects } from "@/components/visual-effects";

// React Bits CountUp, with a critically damped spring and localised numbers.
// Animate on first view, then from the previous value on data refresh.
export function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const enabled = useVisualEffects();
  const ref = useRef<HTMLSpanElement>(null);
  const visible = useInView(ref, { once: true });
  const source = useMotionValue(enabled ? 0 : value);
  const spring = useSpring(source, { stiffness: 270, damping: 33 });
  const display = useTransform(spring, (current) => Math.round(current).toLocaleString());

  useEffect(() => {
    if (!enabled) spring.jump(value);
    if (visible || !enabled) source.set(value);
  }, [source, spring, value, visible, enabled]);

  return (
    <span ref={ref} className={className}>
      {enabled && visible ? <motion.span aria-live="off">{display}</motion.span> : value.toLocaleString()}
    </span>
  );
}
