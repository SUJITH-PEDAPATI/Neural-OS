import { ConversationWorkspace } from "@/components/conversation-workspace";

export default function ConversationsPage({ searchParams }: { searchParams: { id?: string } }) {
  return <ConversationWorkspace initialConversationId={searchParams.id ?? null}/>;
}
