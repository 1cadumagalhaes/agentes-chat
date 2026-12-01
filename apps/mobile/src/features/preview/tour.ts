import { File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { logPerf } from "@/lib/perf-bench";

/** One moment of a scripted walk: what is done, and how long it rests before the next. */
export interface TourStep {
  name: string;
  ms: number;
  run?: () => void;
}

/**
 * The step just done, also in a file of the app's own (`Documents/preview-step.txt`): the Simulator's log reaches the
 * script that takes the pictures seconds late, the file at once (`xcrun simctl get_app_container`).
 */
export function noteStep(name: string) {
  logPerf("previewStep", name);
  try {
    const file = new File(Paths.document, "preview-step.txt");
    file.write(`${Date.now()} ${name}\n`);
  } catch {
    // The log line is still there.
  }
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
          noteStep(next.name);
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
