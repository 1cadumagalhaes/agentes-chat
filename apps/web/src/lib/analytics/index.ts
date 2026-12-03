import { keys, type Me, type ProductAnalyticsConfig, useApi, useAuthConfig, useMe } from "@agenteschat/client";
import {
  type AnalyticsAdapter,
  type AnalyticsProviderId,
  createAnalytics,
  isAnalyticsProvider,
} from "@agenteschat/client/lib/analytics";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

/**
 * Each provider's adapter in the browser (the list is `@agenteschat/tokens/analytics`): one file in this folder that
 * turns the calls into the provider's own, loaded only when the server names it. A provider added to the list must
 * have its entry here: the type checker says so.
 */
const ADAPTERS: Record<AnalyticsProviderId, (config: ProductAnalyticsConfig) => Promise<AnalyticsAdapter | null>> = {
  himetrica: async (config) => (await import("./himetrica")).himetricaAdapter(config),
  http: async (config) => (await import("./http")).httpAdapter(config),
};

/**
 * The web app's product analytics (`@agenteschat/client/lib/analytics`), apart from the installation's usage report
 * (`TELEMETRY`): the provider the server names, through its adapter. One this app doesn't know (a newer server) sends
 * nothing.
 */
export const analytics = createAnalytics(async (config) =>
  isAnalyticsProvider(config.provider) ? ADAPTERS[config.provider](config) : null,
);

/**
 * Keeps `analytics` on the server's provider and the signed-in person, once at the app's root: signed out, or with
 * analytics turned off (`productAnalytics`), it stops and this device forgets them.
 */
export function useAnalytics() {
  const config = useAuthConfig();
  const me = useMe();
  const { i18n } = useTranslation();
  // Nothing is said until each answer came: the calls made meanwhile wait for both (`createAnalytics`).
  const provider = config.data ? (config.data.productAnalytics ?? null) : config.isError ? null : undefined;
  useEffect(() => {
    if (provider !== undefined) analytics.configure(provider);
  }, [provider]);
  const user = me.data?.user;
  const id = me.isPending ? undefined : user && user.productAnalytics !== false ? user.id : null;
  const email = user?.email ?? "";
  const language = i18n.language;
  useEffect(() => {
    if (id !== undefined) analytics.setPerson(id ? { id, email, language } : null);
  }, [id, email, language]);
}

/**
 * The person's switch (the onboarding's line, Settings › Your account): `shown` only where the server has analytics,
 * `on` as `me` says it. Turning it off stops at once, before the server answers; a save that fails puts it back.
 */
export function useAnalyticsSwitch() {
  const api = useApi();
  const qc = useQueryClient();
  const shown = Boolean(useAuthConfig().data?.productAnalytics);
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
