import { useState } from "react";

/**
 * A size of the Code page kept on this device (per person: localStorage), within its bounds (ADR 0215): the list's
 * width, the conversation's, the terminal's height. The kit's `ResizeHandle` between two surfaces changes it
 * (`setSize` while it moves, `save` once let go, `reset` back to `start`).
 */
export function useStoredSize(key: string, min: number, max: number, start: number) {
  const read = () => {
    try {
      const v = Number(localStorage.getItem(key));
      return Number.isFinite(v) && v >= min && v <= max ? v : start;
    } catch {
      return start;
    }
  };
  const [size, setSize] = useState(read);
  const save = (s: number) => {
    try {
      localStorage.setItem(key, String(s));
    } catch {}
  };
  const reset = () => {
    setSize(start);
    save(start);
  };
  return { size, setSize, save, reset, min, max, start };
}
