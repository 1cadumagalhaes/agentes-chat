import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { afterLaunch } from "@/lib/after-launch";

/**
 * Whether a tab other than Conversas draws its screen yet: once the tab is first shown, or once the app is in view and
 * the JavaScript thread has a moment (`afterLaunch`), whichever comes first. The system's tabs mount every tab's root
 * at launch, and drawn then Atividade, Agentes, Threads and Buscar competed with Conversas for the JavaScript thread and
 * the network. Drawn after the launch, still hidden, the tab is ready by the time it is opened, its scroll view in
 * place before the system shows it (the large title folds with the scroll view it finds there). A link straight to the
 * tab focuses it: it draws at once.
 */
export function useTabRootShown(): boolean {
  const focused = useIsFocused();
  const [shown, setShown] = useState(focused);
  if (focused && !shown) setShown(true);
  useEffect(() => (shown ? undefined : afterLaunch(() => setShown(true))), [shown]);
  return shown || focused;
}
