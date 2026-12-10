import { useEffect, useState } from "react";
import { AuthStore } from "../stroes/authStroes";
import { ChatStore } from "../stroes/chatStore";
import ConversationList from "../components/ConversationList";
import SearchUsers from "../components/SearchUsers";
import MessageList from "../components/MessageList";
import MessageInput from "../components/MessageInput";

function formatLastSeen(isoStr: string | null, nowMs: number): string {
  if (!isoStr) return "Offline";
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return "Offline";

  const diffMs = nowMs - date.getTime();
  if (diffMs < 60_000) return "Last seen just now";
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 60) return `Last seen ${diffMins}m ago`;

  const now = new Date(nowMs);
  const timeStr = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) {
    return `Last seen today at ${timeStr}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return `Last seen yesterday at ${timeStr}`;
  }
  const dateStr = date.toLocaleDateString([], { month: "short", day: "numeric" });
  return `Last seen ${dateStr} at ${timeStr}`;
}

export default function ChatPage() {
  const user = AuthStore((s) => s.user);
  const logout = AuthStore((s) => s.logout);

  const initSocket = ChatStore((s) => s.initSocket);
  const teardown = ChatStore((s) => s.teardown);
  const conversations = ChatStore((s) => s.conversations);
  const presenceByUser = ChatStore((s) => s.presenceByUser);
  const activeId = ChatStore((s) => s.activeConversationId);
  const setActiveConversation = ChatStore((s) => s.setActiveConversation);

  const [nowMs, setNowMs] = useState(() => Date.now());

  // Refresh relative "last seen" labels periodically
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Mobile: show sidebar when no conversation is active
  const mobileSidebarOpen = !activeId;

  // Connect WS when chat page mounts, disconnect on unmount
  useEffect(() => {
    initSocket();
    return () => teardown();
  }, [initSocket, teardown]);

  // Find the active conversation to show the header name & presence
  const activeConversation = conversations.find((c) => c.id === activeId);
  const chatPartnerName = activeConversation?.other_username ?? "Chat";
  const partnerPresence = activeConversation?.other_user_id
    ? presenceByUser[activeConversation.other_user_id]
    : undefined;
  const isPartnerOnline =
    partnerPresence?.is_online ?? activeConversation?.is_online ?? false;
  const partnerLastSeen =
    partnerPresence?.last_seen ?? activeConversation?.last_seen ?? null;

  function getInitials(name: string) {
    return name.slice(0, 2).toUpperCase();
  }

  function handleBackToSidebar() {
    setActiveConversation(null);
  }

  return (
    <div className="chat-layout">
      {/* ── Sidebar ── */}
      <aside className={`sidebar${mobileSidebarOpen ? " mobile-visible" : " mobile-hidden"}`}>
        {/* Logo + User */}
        <header className="sidebar-header">
          <span className="sidebar-logo">Chatify</span>
          <div className="sidebar-user">
            <div className="sidebar-avatar">
              {user?.username?.slice(0, 2).toUpperCase() ?? "??"}
            </div>
            <span className="sidebar-username">{user?.username}</span>
            <button
              id="logout-btn"
              className="btn-logout"
              onClick={logout}
              title="Log out"
            >
              ↪
            </button>
          </div>
        </header>

        {/* User Search */}
        <SearchUsers />

        {/* Conversation List */}
        <ConversationList />
      </aside>

      {/* ── Chat Main ── */}
      <main className={`chat-main${!mobileSidebarOpen ? " mobile-visible" : " mobile-hidden"}`}>
        {activeId ? (
          <>
            {/* Chat header */}
            <div className="chat-header">
              {/* Back button — only visible on mobile */}
              <button
                id="back-to-sidebar-btn"
                className="btn-back-mobile"
                onClick={handleBackToSidebar}
                aria-label="Back to conversations"
              >
                ←
              </button>
              <div className="chat-header-avatar">
                {getInitials(chatPartnerName)}
              </div>
              <div>
                <div className="chat-header-name">{chatPartnerName}</div>
                <div className="chat-header-status">
                  <span className={`status-dot${isPartnerOnline ? "" : " offline"}`} />
                  {isPartnerOnline ? "Online" : formatLastSeen(partnerLastSeen, nowMs)}
                </div>
              </div>
            </div>

            {/* Messages */}
            <MessageList conversationId={activeId} />

            {/* Input */}
            <MessageInput conversationId={activeId} />
          </>
        ) : (
          <div className="chat-empty">
            <div className="chat-empty-icon">💬</div>
            <div className="chat-empty-title">Welcome to Chatify</div>
            <div className="chat-empty-sub">
              Select a conversation from the sidebar, or search for a user to start chatting.
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
