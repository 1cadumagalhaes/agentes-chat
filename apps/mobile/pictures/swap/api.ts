import type { ApiClient } from "@agenteschat/client";
import { busy, current } from "../world";

/**
 * A call the made-up workspace has no answer for: logged, and refused as a server's error would be, so the screen shows
 * its own failure where the picture can see it. Reading further into it gives more of the same.
 */
export function missing(kind: string, path: string): unknown {
  return new Proxy(() => {}, {
    get: (_target, key) => (typeof key === "symbol" || key === "then" ? undefined : missing(kind, `${path}.${key}`)),
    apply: () => {
      console.log(`[pictures] ${kind}-missing ${path}`);
      return Promise.reject(new Error(`Not in the made-up workspace: ${path}`));
    },
  });
}

/** Counts every call in flight, at any depth, so the settle probe knows when the screen has its data. */
function watched<T extends object>(target: T, path: string): T {
  return new Proxy(target, {
    get(object, key, receiver) {
      const value = Reflect.get(object, key, receiver);
      if (typeof key === "symbol") return value;
      const at = path ? `${path}.${key}` : key;
      if (value === undefined && key !== "then") return missing("api", at);
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          const out = value.apply(object, args);
          if (!(out instanceof Promise)) return out;
          busy.calls++;
          return out.finally(() => {
            busy.calls--;
            busy.last = performance.now();
          });
        };
      }
      return value && typeof value === "object" ? watched(value, at) : value;
    },
  });
}

let api: ApiClient | null = null;

/** The made-up workspace's server, whatever the place. */
export const createApi = (_place: string): ApiClient => {
  api ??= watched(current().api, "");
  return api;
};

export const startupRequestCount = (): number => 0;

export const refreshCookieOnRefusal = (): (() => void) => () => {};

type Real = typeof import("@/lib/api");
type Mine = typeof import("./api");
const _all: Record<Exclude<keyof Real, keyof Mine>, never> = {};
