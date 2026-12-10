import { Fragment, useEffect, useRef, useState } from "react";
import { ChatStore } from "../stroes/chatStore";
import { AuthStore } from "../stroes/authStroes";
import MessageBubble, { type GroupPos } from "./MessageBubble";
import TypingIndicator from "./TypingIndicator";
import type { Message } from "../types";

interface Props {
  conversationId: string;
}

const GROUP_WINDOW_MS = 2 * 60 * 1000;
const EMPTY_MESSAGES: Message[] = [];

function formatDateDivider(isoStr: string): string {
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
  });
}

function sameSenderBurst(a: Message, b: Message, myUserId?: string): boolean {
  const aSender = a.sender_id === "me" ? myUserId : a.sender_id;
  const bSender = b.sender_id === "me" ? myUserId : b.sender_id;
  if (!aSender || aSender !== bSender) return false;
  const aDate = new Date(a.created_at);
  const bDate = new Date(b.created_at);
  if (aDate.toDateString() !== bDate.toDateString()) return false;
  return Math.abs(bDate.getTime() - aDate.getTime()) <= GROUP_WINDOW_MS;
}

export default function MessageList({ conversationId }: Props) {
  const messages = ChatStore((s) => s.messages[conversationId]) ?? EMPTY_MESSAGES;
  const typingMap = ChatStore((s) => s.typingUsers[conversationId]) ?? {};
  const hasMore = ChatStore((s) => s.hasMoreByConv[conversationId] ?? false);
  const loadingMore = ChatStore((s) => s.loadingMoreByConv[conversationId] ?? false);
  const loadOlderMessages = ChatStore((s) => s.loadOlderMessages);
  const retryMessage = ChatStore((s) => s.retryMessage);
  const me = AuthStore((s) => s.user);

  const listRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevLenRef = useRef(0);
  const isNearBottomRef = useRef(true);
  const [scrolledUpConvId, setScrolledUpConvId] = useState<string | null>(null);
  const showScrollDown = scrolledUpConvId === conversationId;

  // Reset scroll tracking when switching conversations
  useEffect(() => {
    prevLenRef.current = 0;
    isNearBottomRef.current = true;
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
    });
  }, [conversationId]);

  // Auto-scroll on new messages when near bottom or sent by me
  useEffect(() => {
    const prevLen = prevLenRef.current;
    prevLenRef.current = messages.length;
    if (messages.length === 0) return;

    const last = messages[messages.length - 1];
    const lastIsMine = last.sender_id === me?.user_id || last.sender_id === "me";

    if (prevLen === 0) {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
    } else if (messages.length > prevLen && (isNearBottomRef.current || lastIsMine)) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, me?.user_id]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 80;
    isNearBottomRef.current = nearBottom;
    setScrolledUpConvId(nearBottom ? null : conversationId);
  }

  async function handleLoadOlder() {
    const el = listRef.current;
    const prevScrollHeight = el?.scrollHeight ?? 0;
    const prevScrollTop = el?.scrollTop ?? 0;
    await loadOlderMessages(conversationId);
    requestAnimationFrame(() => {
      if (el) {
        el.scrollTop = el.scrollHeight - prevScrollHeight + prevScrollTop;
      }
    });
  }

  function scrollToBottom() {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  const typingNames = Object.entries(typingMap)
    .filter(([userId]) => userId !== me?.user_id)
    .map(([, entry]) => entry.username);

  if (messages.length === 0) {
    return (
      <>
        <div className="message-list" style={{ justifyContent: "center", alignItems: "center" }}>
          <div style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
            No messages yet — say hello! 👋
          </div>
        </div>
        <TypingIndicator names={typingNames} />
      </>
    );
  }

  return (
    <div className="message-list-wrap">
      <div className="message-list" ref={listRef} onScroll={handleScroll}>
        {hasMore && (
          <div className="load-older-wrap">
            <button
              type="button"
              className="btn-load-older"
              onClick={handleLoadOlder}
              disabled={loadingMore}
            >
              {loadingMore ? "Loading…" : "Load earlier messages"}
            </button>
          </div>
        )}

        {messages.map((msg, idx) => {
          const prev = idx > 0 ? messages[idx - 1] : null;
          const next = idx < messages.length - 1 ? messages[idx + 1] : null;

          const showDateDivider =
            !prev ||
            new Date(prev.created_at).toDateString() !==
              new Date(msg.created_at).toDateString();

          const connectedPrev = prev ? sameSenderBurst(prev, msg, me?.user_id) : false;
          const connectedNext = next ? sameSenderBurst(msg, next, me?.user_id) : false;

          let groupPos: GroupPos = "single";
          if (connectedPrev && connectedNext) groupPos = "middle";
          else if (connectedPrev) groupPos = "last";
          else if (connectedNext) groupPos = "first";

          const isMine = msg.sender_id === me?.user_id || msg.sender_id === "me";

          return (
            <Fragment key={msg.temp_id ?? msg.id}>
              {showDateDivider && (
                <div className="message-date-divider">
                  <span>{formatDateDivider(msg.created_at)}</span>
                </div>
              )}
              <MessageBubble
                message={msg}
                isMine={isMine}
                groupPos={groupPos}
                isGroupStart={!connectedPrev && !showDateDivider && idx > 0}
                onRetry={
                  msg.failed && msg.temp_id
                    ? () => retryMessage(conversationId, msg.temp_id!)
                    : undefined
                }
              />
            </Fragment>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {showScrollDown && (
        <button
          type="button"
          className="btn-scroll-bottom"
          onClick={scrollToBottom}
          aria-label="Scroll to latest messages"
          title="Jump to latest"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      )}

      <TypingIndicator names={typingNames} />
    </div>
  );
}
