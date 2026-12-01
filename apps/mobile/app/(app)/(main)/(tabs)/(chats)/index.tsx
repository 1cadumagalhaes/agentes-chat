import { ChatsScreen } from "@/features/chats/ChatsScreen";
import { SectionBar } from "@/features/dock/SectionBar";

/** Conversas (the home: `/`). */
export default function ChatsTab() {
  return (
    <>
      <ChatsScreen />
      <SectionBar section="chats" />
    </>
  );
}
