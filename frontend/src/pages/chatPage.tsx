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
  const socketStatus = ChatStore((s) => s.socketStatus);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light"
  );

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

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem("chatify-theme", next);
  }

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
        <header className="sidebar-header">
          <div className="sidebar-brand">
            <div className="sidebar-logo-mark" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <span className="sidebar-logo">Chatify</span>
          </div>

          <div className="sidebar-user">
            <div className="sidebar-avatar" title={user?.username}>
              {user?.username?.slice(0, 2).toUpperCase() ?? "??"}
            </div>
            <span className="sidebar-username">{user?.username}</span>

            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {theme === "dark" ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
              )}
            </button>

            <button
              id="logout-btn"
              type="button"
              className="icon-btn"
              onClick={logout}
              title="Log out"
              aria-label="Log out"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </button>
          </div>
        </header>

        <SearchUsers />
        <ConversationList />
      </aside>

      {/* ── Chat Main ── */}
      <main className={`chat-main${!mobileSidebarOpen ? " mobile-visible" : " mobile-hidden"}`}>
        {socketStatus === "reconnecting" && (
          <div className="ws-banner" role="status" aria-live="polite">
            <span className="ws-banner-dot" />
            Reconnecting to live chat…
          </div>
        )}

        {activeId ? (
          <>
            <div className="chat-header">
              <button
                id="back-to-sidebar-btn"
                type="button"
                className="btn-back-mobile"
                onClick={handleBackToSidebar}
                aria-label="Back to conversations"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>

              <div className="chat-header-avatar-wrap">
                <div className="chat-header-avatar">
                  {getInitials(chatPartnerName)}
                </div>
                {isPartnerOnline && <span className="conv-online-badge" aria-label="Online" />}
              </div>

              <div>
                <div className="chat-header-name">{chatPartnerName}</div>
                <div className="chat-header-status">
                  <span className={`status-dot${isPartnerOnline ? "" : " offline"}`} />
                  {isPartnerOnline ? "Online" : formatLastSeen(partnerLastSeen, nowMs)}
                </div>
              </div>
            </div>

            <MessageList conversationId={activeId} />
            <MessageInput conversationId={activeId} />
          </>
        ) : (
          <div className="chat-empty">
            <div className="chat-empty-icon" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <div className="chat-empty-title">Welcome to Chatify</div>
            <div className="chat-empty-sub">
              Pick a conversation from the sidebar or search for a username to start messaging.
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
