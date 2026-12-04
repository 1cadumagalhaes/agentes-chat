import { viewParamsOf } from "@agenteschat/client/lib/extensions";
import { useLocalSearchParams } from "expo-router";
import { ExtensionPageScreen } from "@/features/extensions/ExtensionScreens";
import { isSafeId } from "@/features/shared/logic";
import { LandOn } from "@/ui/navigation";

/**
 * An extension's view as a page (ADR 0275 §8): `/extension/<id>/<view>`, its params in `?p=` (JSON, checked) and its
 * name in `?t=` while it loads. A view the package doesn't have says so and offers its first page; an id that can't be
 * one goes home.
 */
export default function ExtensionViewRoute() {
  const { id, view, p, t } = useLocalSearchParams<{ id?: string; view?: string; p?: string; t?: string }>();
  if (!isSafeId(id)) return <LandOn href="/" />;
  return (
    <ExtensionPageScreen
      key={`${id}:${view ?? ""}:${p ?? ""}`}
      id={id}
      view={view || null}
      params={viewParamsOf(p)}
      title={t || null}
    />
  );
}
