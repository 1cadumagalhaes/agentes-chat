import { useApi, useAuthConfig, useMe } from "@agenteschat/client";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { analytics as Controller } from "./index";

/**
 * The app root's side of product analytics (ADR 0274). The controller (`./index`) stays out of the first load
 * (`scripts/bundle-budget.ts`): the screens that say something (the onboarding, the welcome) import it, and this hook
 * only where the server collects. Where it doesn't, the controller never learns a server, so whatever a screen said
 * waits in it and goes nowhere.
 */
let ready: typeof Controller | null = null;
let loading: Promise<typeof Controller> | null = null;
const controller = () => {
  loading ??= import("./index").then((m) => {
    ready = m.analytics;
    return m.analytics;
  });
  return loading;
};

/**
 * Keeps the controller on the server and the signed-in person, once at the app's root: signed out, or with analytics
 * turned off (`productAnalytics`), what waits is dropped and nothing more is said. What waits goes as the page hides, so
 * a tab closed right after a step still says it.
 */
export function useAnalytics() {
  const api = useApi();
  const collects = useAuthConfig().data?.productAnalytics === true;
  const me = useMe();
  const { i18n } = useTranslation();
  useEffect(() => {
    if (!collects) return;
    let gone = false;
    void controller().then((analytics) => {
      if (!gone) analytics.configure((batch) => api.account.sendEvents(batch));
    });
    return () => {
      gone = true;
    };
  }, [collects, api]);
  const user = me.data?.user;
  // Nothing is said until `me` answered: the calls made meanwhile wait for it (`createAnalytics`).
  const id = me.isPending ? undefined : user && user.productAnalytics !== false ? user.id : null;
  const language = i18n.language;
  useEffect(() => {
    if (!collects || id === undefined) return;
    let gone = false;
    void controller().then((analytics) => {
      if (!gone) analytics.setPerson(id ? { id, language } : null);
    });
    return () => {
      gone = true;
    };
  }, [collects, id, language]);
  useEffect(() => {
    // As the page hides, at once: a send started after the event may never leave.
    const flush = () => ready?.flush();
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", flush);
    };
  }, []);
}
