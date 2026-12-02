import { ApiProvider } from "@agenteschat/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { MeScreen } from "@/features/me/MeScreen";
import { ME_ORGS, meStandInCache, silentApi } from "@/features/preview/me-stand-in";
import { stage } from "@/features/preview/stage";
import { useTour } from "@/features/preview/tour";
import { PreviewOrg } from "@/providers/org";

/**
 * How long each step stays in view: the pictures' script waits 1.5 s after a step, then takes one, and the next step
 * must come after that picture. On a busy runner a picture of this screen took seconds: 3 and 5 s apart, the script
 * missed every step.
 */
const STEP_MS = 9000;
/** When the walk starts, once the push has settled and the page has drawn its lists. */
const WALK_FROM_MS = 3500;

/**
 * Where the walk takes the page, in points from rest: the photo and the name going under the bar, the workspace's
 * group at the top of the screen (under the status bar and the bar's buttons), and the lists further down.
 */
const STEPS: [string, number][] = [
  ["me-photo", 200],
  ["me-under", 430],
  ["me-far", 760],
];

/**
 * Measuring builds only: You (`MeScreen`, the app's own screen) as pushed from a tab root's mark, with the bar the
 * app's stack gives it (`_layout`: clear, over its sky), on a stand-in person in their personal workspace with two more
 * and six agents of their own (`me-stand-in`). Nothing reaches the server: the screen has a cache of its own and an API
 * that never answers. It walks itself (`useTour`): at rest, then scrolled step by step under the bar.
 */
export default function PreviewKitMe() {
  const [cache] = useState(meStandInCache);
  const [api] = useState(silentApi);
  useEffect(() => () => cache.clear(), [cache]);
  useTour(
    [
      { name: "me-rest", ms: STEP_MS },
      ...STEPS.map(([name, y]) => ({
        name,
        ms: STEP_MS,
        run: () => stage.scroll?.current?.scrollTo({ y, animated: false }),
      })),
      { name: "done", ms: 0 },
    ],
    WALK_FROM_MS,
  );
  return (
    <QueryClientProvider client={cache}>
      <ApiProvider client={api}>
        <PreviewOrg orgs={ME_ORGS}>
          <MeScreen />
        </PreviewOrg>
      </ApiProvider>
    </QueryClientProvider>
  );
}
