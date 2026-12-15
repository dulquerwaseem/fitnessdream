import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Counts up to `value` once, on the component's first real mount (e.g. once
 * dashboard data has loaded and the real stat first appears) — never on
 * later refetches, which just snap the displayed number straight to the new
 * value with no animation. Respects prefers-reduced-motion by skipping the
 * animation entirely and showing the final value immediately.
 */
export function CountUp({
  value, duration = 600, className, format,
}: { value: number; duration?: number; className?: string; format?: (n: number) => string }) {
  const [display, setDisplay] = useState(0);
  const mountedOnce = useRef(false);

  useEffect(() => {
    const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (mountedOnce.current || reduceMotion) {
      mountedOnce.current = true;
      setDisplay(value);
      return;
    }
    mountedOnce.current = true;

    let raf: number;
    const start = performance.now();
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setDisplay(Math.round(value * easeOutCubic(t)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return <span className={cn("tabular-nums", className)}>{format ? format(display) : display.toLocaleString("en-IN")}</span>;
}
