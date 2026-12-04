import { useLocalSearchParams } from "expo-router";
import { ExtensionPageScreen } from "@/features/extensions/ExtensionScreens";
import { isSafeId } from "@/features/shared/logic";
import { LandOn } from "@/ui/navigation";

/** An extension with no view named (`/extension/<id>`, a link to it on the web): its first page (ADR 0275 §8). */
export default function ExtensionFirstPageRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  if (!isSafeId(id)) return <LandOn href="/" />;
  return <ExtensionPageScreen key={id} id={id} view={null} params={null} title={null} />;
}
