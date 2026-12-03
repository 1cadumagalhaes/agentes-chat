import { useApi, useAuthConfig, useMe } from "@agenteschat/client";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

/** The controller (`./index`), loaded apart from the first load (`scripts/bundle-budget.ts`). */
const controller = () => import("./index").then((m) => m.analytics);

/**
 * Product analytics at the app's root (ADR 0274), only where the server collects: keeps the controller on this server
 * and the signed-in person; signed out, or with analytics turned off (`productAnalytics`), what waits is dropped and
 * nothing more is said. Where the server doesn't collect, the controller never loads here or learns a server, so
 * whatever a screen said waits in it and goes nowhere.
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
}
