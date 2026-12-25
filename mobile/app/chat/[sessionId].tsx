import { useLocalSearchParams, useRouter } from "expo-router";
import { ChatConversation } from "@/components/ChatConversation";

export default function ChatDetailScreen() {
  const params = useLocalSearchParams<{
    sessionId: string;
    chatId?: string;
    title?: string;
    initialDraft?: string;
  }>();
  const router = useRouter();
  return (
    <ChatConversation
      {...params}
      onOpened={(next) => router.replace({ pathname: "/chat/[sessionId]", params: { ...next } })}
    />
  );
}
