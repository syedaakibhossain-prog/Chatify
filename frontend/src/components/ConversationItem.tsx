import { AuthStore } from "../stroes/authStroes";
import { ChatStore } from "../stroes/chatStore";
import type { Conversation } from "../types";

interface Props {
  conversation: Conversation;
  isActive: boolean;
}

function getInitials(name: string): string {
  return name.slice(0, 2).toUpperCase();
}

function formatPreviewTime(isoStr: string): string {
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return "Yesterday";
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function ConversationItem({ conversation, isActive }: Props) {
  const setActive = ChatStore((s) => s.setActiveConversation);
  const me = AuthStore((s) => s.user);
  const presence = ChatStore((s) =>
    conversation.other_user_id ? s.presenceByUser[conversation.other_user_id] : undefined
  );
  const convMessages = ChatStore((s) => s.messages[conversation.id]);
  const unreadCount = ChatStore((s) => s.unreadCountByConv[conversation.id] ?? 0);
  const typingMap = ChatStore((s) => s.typingUsers[conversation.id]);

  const displayName = conversation.other_username ?? "Unknown";
  const isOnline = presence?.is_online ?? conversation.is_online ?? false;

  const isPartnerTyping = typingMap
    ? Object.keys(typingMap).some((uid) => uid !== me?.user_id)
    : false;

  const lastMessage =
    convMessages && convMessages.length > 0
      ? convMessages[convMessages.length - 1]
      : null;

  let previewText = isOnline ? "Online" : "Offline";
  if (isPartnerTyping) {
    previewText = "typing…";
  } else if (lastMessage) {
    const mine = lastMessage.sender_id === me?.user_id || lastMessage.sender_id === "me";
    const body = lastMessage.is_deleted ? "Message deleted" : lastMessage.content;
    previewText = mine ? `You: ${body}` : body;
  }

  return (
    <div
      className={`conv-item${isActive ? " active" : ""}`}
      onClick={() => setActive(conversation.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setActive(conversation.id);
        }
      }}
    >
      <div className="conv-avatar-wrap">
        <div className="conv-avatar">{getInitials(displayName)}</div>
        {isOnline && <span className="conv-online-badge" aria-label="Online" />}
      </div>

      <div className="conv-info">
        <div className="conv-top-row">
          <div className="conv-name">{displayName}</div>
          {lastMessage && (
            <span className="conv-time">{formatPreviewTime(lastMessage.created_at)}</span>
          )}
        </div>
        <div className="conv-bottom-row">
          <div
            className={`conv-preview${unreadCount > 0 ? " unread" : ""}`}
            style={isPartnerTyping ? { color: "var(--accent)", fontWeight: 500 } : undefined}
          >
            {previewText}
          </div>
          {unreadCount > 0 && (
            <span className="conv-unread-badge" aria-label={`${unreadCount} unread`}>
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
