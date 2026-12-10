import type { Message } from "../types";

export type GroupPos = "single" | "first" | "middle" | "last";

interface Props {
  message: Message;
  isMine: boolean;
  groupPos: GroupPos;
  isGroupStart: boolean;
  onRetry?: () => void;
}

function formatTime(isoStr: string): string {
  try {
    return new Date(isoStr).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function MessageBubble({
  message,
  isMine,
  groupPos,
  isGroupStart,
  onRetry,
}: Props) {
  const rowClass = `bubble-row ${isMine ? "own" : "other"}${isGroupStart ? " group-start" : ""}`;

  let bubbleClass = `bubble ${isMine ? "own" : "other"} group-${groupPos}`;
  if (message.pending) bubbleClass += " pending";
  if (message.failed) bubbleClass += " failed";

  return (
    <div className={rowClass}>
      <div
        className={bubbleClass}
        onClick={message.failed ? onRetry : undefined}
        title={message.failed ? "Click to retry sending" : undefined}
      >
        {message.is_deleted ? (
          <em style={{ opacity: 0.65 }}>Message deleted</em>
        ) : (
          message.content
        )}
        <span className="bubble-meta">
          {message.pending ? (
            "Sending…"
          ) : message.failed ? (
            <>
              Failed <span className="bubble-retry-link">Retry</span>
            </>
          ) : (
            <>
              <span>{formatTime(message.created_at)}</span>
              {isMine && (
                <span
                  className={message.is_read ? "bubble-status-read" : undefined}
                  aria-label={message.is_read ? "Read" : "Sent"}
                >
                  {message.is_read ? "✓✓" : "✓"}
                </span>
              )}
            </>
          )}
        </span>
      </div>
    </div>
  );
}
