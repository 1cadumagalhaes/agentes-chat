import { keys, type Me, useApi, useAuthConfig, useMe } from "@agenteschat/client";
import { createAnalytics } from "@agenteschat/client/lib/analytics";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * The web app's product analytics (`@agenteschat/client/lib/analytics`, ADR 0274), apart from the installation's
 * usage report (`TELEMETRY`): what the person does goes to this server, which sends it on where it collects. Imported
 * by the screens that say something and, once the server answered, by the root (`./root`), never by the first screen's
 * code.
 */
export const analytics = createAnalytics();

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
