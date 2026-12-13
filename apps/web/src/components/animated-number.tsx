import { useEffect } from "react";
import { motion, useMotionValue, useSpring, useTransform, useReducedMotion } from "motion/react";

export function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const reduced = useReducedMotion();
  const source = useMotionValue(value);
  const spring = useSpring(source, { stiffness: 120, damping: 18 });
  const display = useTransform(spring, (current) => Math.round(current).toLocaleString());

  useEffect(() => {
    source.set(value);
  }, [source, value]);

  if (reduced) {
    return <span className={className}>{value.toLocaleString()}</span>;
  }

  return <motion.span className={className}>{display}</motion.span>;
}