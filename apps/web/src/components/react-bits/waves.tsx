import { useEffect, useRef } from "react";
import { Noise } from "./noise";

// React Bits Waves adapted for short, wide headers. One field per route,
// with a smaller sampling grid and no idle work outside the viewport.
export function Waves({ seed }: { seed: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const field = new Noise(seed);
    let width = 0,
      height = 0,
      frame = 0,
      last = 0;
    let cursor = -500,
      target = -500;
    const resize = new ResizeObserver(() => {
      const ratio = Math.min(devicePixelRatio, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    });
    resize.observe(canvas);
    function draw(time: number) {
      frame = requestAnimationFrame(draw);
      if (time - last < 40 || !width) return;
      last = time;
      cursor += (target - cursor) * 0.13;
      ctx!.clearRect(0, 0, width, height);
      ctx!.beginPath();
      for (let i = 0; i < 26; i++) {
        for (let x = 0; x <= width + 6; x += 6) {
          const phase = field.perlin2(x * 0.002 + time * 0.00004, i * 0.018 + 0.35);
          const ripple = 15 * Math.exp(-Math.pow((x - cursor) / 78, 2));
          const y = height * 0.18 + i * 3.6 + Math.sin(phase * 5) * 28 - ripple;
          if (!x) ctx!.moveTo(x, y);
          else ctx!.lineTo(x, y);
        }
      }
      ctx!.strokeStyle = "#fff";
      ctx!.lineWidth = 0.85;
      ctx!.stroke();
    }
    function move(e: PointerEvent) {
      const rect = canvas!.getBoundingClientRect();
      target = e.clientY < rect.bottom ? e.clientX - rect.left : -500;
    }
    const visibility = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      if (entry?.isIntersecting) {
        frame = requestAnimationFrame(draw);
        window.addEventListener("pointermove", move, { passive: true });
      }
    });
    visibility.observe(canvas);
    return () => {
      resize.disconnect();
      visibility.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
    };
  }, [seed]);
  return <canvas ref={ref} className="bits-waves" aria-hidden />;
}
