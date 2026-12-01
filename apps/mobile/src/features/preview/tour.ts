import { useEffect, useState } from "react";
import { logPerf } from "@/lib/perf-bench";

/** One moment of a scripted walk: what is done, and how long it rests before the next. */
export interface TourStep {
  name: string;
  ms: number;
  run?: () => void;
}

/**
 * Measuring builds only: walks `steps` once the screen is up, saying each in the device log once done
 * (`[perf] previewStep "<name>"`): the script that takes the pictures waits for it, lets the screen settle and takes
 * one. Returns the step in view, for the note on the screen.
 */
export function useTour(steps: readonly TourStep[], from = 1800): string {
  const [step, setStep] = useState("start");
  // biome-ignore lint/correctness/useExhaustiveDependencies: one walk per screen, as it first shows
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    let at = from;
    for (const next of steps) {
      timers.push(
        setTimeout(() => {
          next.run?.();
          setStep(next.name);
          logPerf("previewStep", next.name);
        }, at),
      );
      at += next.ms;
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);
  return step;
}
