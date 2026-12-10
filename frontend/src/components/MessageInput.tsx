import { useState, useRef, useCallback, useEffect } from "react";
import { ChatStore } from "../stroes/chatStore";
import { chatSocket } from "../realtime/socket";

interface Props {
  conversationId: string;
}

const TYPING_DEBOUNCE_MS = 1500;
const QUICK_EMOJIS = ["😀", "😂", "❤️", "👍", "🔥", "🎉", "🙏", "✨", "😎", "🤔", "😢", "💯"];

export default function MessageInput({ conversationId }: Props) {
  const [text, setText] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const sendMessage = ChatStore((s) => s.sendMessage);
  const isTypingRef = useRef(false);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);

  const stopTyping = useCallback(() => {
    if (isTypingRef.current) {
      isTypingRef.current = false;
      chatSocket.sendTypingStop(conversationId);
    }
  }, [conversationId]);

  useEffect(() => {
    return () => {
      clearTimeout(typingTimerRef.current);
      stopTyping();
    };
  }, [stopTyping]);

  // Close emoji popover on outside click
  useEffect(() => {
    if (!showEmoji) return;
    function onDown(e: MouseEvent) {
      if (areaRef.current && !areaRef.current.contains(e.target as Node)) {
        setShowEmoji(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showEmoji]);

  // Auto-resize textarea height
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);

  function triggerTyping() {
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      chatSocket.sendTypingStart(conversationId);
    }
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(stopTyping, TYPING_DEBOUNCE_MS);
  }

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setText(e.target.value);
    triggerTyping();
  }

  function insertEmoji(emoji: string) {
    setText((prev) => prev + emoji);
    setShowEmoji(false);
    triggerTyping();
    textareaRef.current?.focus();
  }

  function handleSend() {
    const content = text.trim();
    if (!content) return;

    stopTyping();
    clearTimeout(typingTimerRef.current);
    setShowEmoji(false);

    sendMessage(conversationId, content);
    setText("");
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className="message-input-area" ref={areaRef}>
      {showEmoji && (
        <div className="emoji-popover" role="listbox" aria-label="Emoji picker">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="emoji-btn"
              onClick={() => insertEmoji(emoji)}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      <div className="message-input-row">
        <button
          type="button"
          className="btn-emoji-toggle"
          onClick={() => setShowEmoji((v) => !v)}
          aria-label="Insert emoji"
          title="Emoji"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" />
            <path d="M8 14s1.5 2 4 2 4-2 4-2" />
            <line x1="9" y1="9" x2="9.01" y2="9" />
            <line x1="15" y1="9" x2="15.01" y2="9" />
          </svg>
        </button>

        <textarea
          ref={textareaRef}
          id={`msg-input-${conversationId}`}
          className="message-textarea"
          rows={1}
          placeholder="Message… (Enter to send, Shift+Enter for newline)"
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          autoFocus
        />

        <button
          id="send-message-btn"
          type="button"
          className="btn-send"
          onClick={handleSend}
          disabled={!text.trim()}
          aria-label="Send message"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13" />
            <polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
        </button>
      </div>
    </div>
  );
}
