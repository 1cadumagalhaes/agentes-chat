import { keys, type Me, useApi, useAuthConfig, useMe } from "@agenteschat/client";
import { createAnalytics } from "@agenteschat/client/lib/analytics";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

/**
 * The web app's product analytics (`@agenteschat/client/lib/analytics`, ADR 0274), apart from the installation's
 * usage report (`TELEMETRY`): what the person does goes to this server, which sends it on where it collects.
 */
export const analytics = createAnalytics();

/**
 * Keeps `analytics` on the server (where it collects) and the signed-in person, once at the app's root: signed out, or
 * with analytics turned off (`productAnalytics`), what waits is dropped and nothing more is said. What waits goes as the
 * page hides, so a tab closed right after a step still says it.
 */
export function useAnalytics() {
  const api = useApi();
  const config = useAuthConfig();
  const me = useMe();
  const { i18n } = useTranslation();
  // Nothing is said until each answer came: the calls made meanwhile wait for both (`createAnalytics`).
  const collects = config.data ? config.data.productAnalytics === true : config.isError ? false : undefined;
  useEffect(() => {
    if (collects !== undefined) analytics.configure(collects ? (batch) => api.account.sendEvents(batch) : null);
  }, [collects, api]);
  const user = me.data?.user;
  const id = me.isPending ? undefined : user && user.productAnalytics !== false ? user.id : null;
  const language = i18n.language;
  useEffect(() => {
    if (id !== undefined) analytics.setPerson(id ? { id, language } : null);
  }, [id, language]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") analytics.flush();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", analytics.flush);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", analytics.flush);
    };
  }, []);
}

/**
 * The person's switch (the onboarding's line, Settings › Your account): `shown` only where the server collects, `on`
 * as `me` says it. Turning it off stops at once, before the server answers; a save that fails puts it back.
 */
export function useAnalyticsSwitch() {
  const api = useApi();
  const qc = useQueryClient();
  const shown = useAuthConfig().data?.productAnalytics === true;
  const on = useMe().data?.user.productAnalytics !== false;
  const put = (value: boolean) => {
    const now = qc.getQueryData<Me>(keys.me);
    if (now) qc.setQueryData<Me>(keys.me, { ...now, user: { ...now.user, productAnalytics: value } });
  };
  const save = useMutation({
    mutationFn: (value: boolean) => api.account.setProductAnalytics(value),
    onMutate: (value) => put(value),
    onError: (_e, value) => put(!value),
  });
  return { shown, on, set: (value: boolean) => save.mutate(value), saving: save.isPending };
}
