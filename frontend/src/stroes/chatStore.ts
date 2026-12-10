import { create } from "zustand";
import { conversationApi } from "../api/conversations";
import { messagesApi } from "../api/messages";
import { chatSocket } from "../realtime/socket";
import type {
  Conversation,
  Message,
  WsInbound,
} from "../types";

interface TypingEntry {
  username: string;
  at: number;
}

export interface PresenceEntry {
  is_online: boolean;
  last_seen?: string | null;
}

interface ChatState {
  // ── Data ──────────────────────────────────────────────────────────
  conversations: Conversation[];
  /** Messages keyed by conversationId */
  messages: Record<string, Message[]>;
  activeConversationId: string | null;
  /** { conversationId: { userId: TypingEntry } } */
  typingUsers: Record<string, Record<string, TypingEntry>>;
  /** { userId: PresenceEntry } */
  presenceByUser: Record<string, PresenceEntry>;
  conversationsLoaded: boolean;

  // ── Actions ───────────────────────────────────────────────────────
  initSocket: () => void;
  teardown: () => void;
  loadConversations: () => Promise<void>;
  setActiveConversation: (id: string | null) => Promise<void>;
  loadMessages: (conversationId: string) => Promise<void>;
  sendMessage: (conversationId: string, content: string) => void;
  addConversation: (conv: Conversation) => void;
}

function bumpConversation(
  conversations: Conversation[],
  conversationId: string
): Conversation[] {
  const idx = conversations.findIndex((c) => c.id === conversationId);
  if (idx <= 0) return conversations;
  const next = [...conversations];
  const [target] = next.splice(idx, 1);
  next.unshift(target);
  return next;
}

export const ChatStore = create<ChatState>((set, get) => {
  // Cleanup ref for WS subscription
  let _unsubscribe: (() => void) | null = null;

  // ── WebSocket frame handler ───────────────────────────────────────
  function handleWsFrame(msg: WsInbound): void {
    switch (msg.type) {
      case "message:new": {
        const { message } = msg;
        set((s) => {
          const prev = s.messages[message.conversation_id] ?? [];
          // avoid duplicates (might also come as ack)
          if (prev.find((m) => m.id === message.id)) return s;
          return {
            conversations: bumpConversation(s.conversations, message.conversation_id),
            messages: {
              ...s.messages,
              [message.conversation_id]: [...prev, message],
            },
          };
        });
        break;
      }

      case "message:ack": {
        const { temp_id, message } = msg;
        set((s) => {
          const prev = s.messages[message.conversation_id] ?? [];
          const updated = prev
            .filter((m) => m.temp_id !== temp_id)          // remove optimistic
            .filter((m) => m.id !== message.id);            // avoid duplicates
          return {
            conversations: bumpConversation(s.conversations, message.conversation_id),
            messages: {
              ...s.messages,
              [message.conversation_id]: [...updated, message],
            },
          };
        });
        break;
      }

      case "typing:update": {
        const { conversation_id, user_id, username, is_typing } = msg;
        set((s) => {
          const convTyping = { ...(s.typingUsers[conversation_id] ?? {}) };
          if (is_typing) {
            convTyping[user_id] = { username, at: Date.now() };
          } else {
            delete convTyping[user_id];
          }
          return {
            typingUsers: { ...s.typingUsers, [conversation_id]: convTyping },
          };
        });
        break;
      }

      case "conversation:new": {
        // Another user started a conversation with me — add it to the sidebar
        // immediately so I don't have to refresh.
        const { id, other_username, other_user_id, is_online, last_seen } = msg;
        set((s) => {
          const nextPresence =
            other_user_id !== undefined
              ? {
                  ...s.presenceByUser,
                  [other_user_id]: {
                    is_online: Boolean(is_online),
                    last_seen: last_seen ?? null,
                  },
                }
              : s.presenceByUser;
          if (s.conversations.find((c) => c.id === id)) {
            return { presenceByUser: nextPresence };
          }
          return {
            presenceByUser: nextPresence,
            conversations: [
              { id, other_username, other_user_id, is_online, last_seen },
              ...s.conversations,
            ],
          };
        });
        break;
      }

      case "presence:update": {
        const { user_id, is_online, last_seen } = msg;
        set((s) => ({
          presenceByUser: {
            ...s.presenceByUser,
            [user_id]: {
              is_online,
              last_seen: last_seen ?? s.presenceByUser[user_id]?.last_seen ?? null,
            },
          },
          conversations: s.conversations.map((c) =>
            c.other_user_id === user_id
              ? {
                  ...c,
                  is_online,
                  last_seen: last_seen ?? c.last_seen ?? null,
                }
              : c
          ),
        }));
        break;
      }

      case "read:update": {
        const { conversation_id, user_id } = msg;
        set((s) => {
          const prev = s.messages[conversation_id];
          if (!prev) return s;
          return {
            messages: {
              ...s.messages,
              [conversation_id]: prev.map((m) =>
                m.sender_id !== user_id ? { ...m, is_read: true } : m
              ),
            },
          };
        });
        break;
      }

      case "ready":
      case "pong":
      case "error":
      default:
        break;
    }
  }

  return {
    conversations: [],
    messages: {},
    activeConversationId: null,
    typingUsers: {},
    presenceByUser: {},
    conversationsLoaded: false,

    // ── initSocket ─────────────────────────────────────────────────
    initSocket: () => {
      chatSocket.connect();
      _unsubscribe = chatSocket.subscribe(handleWsFrame);
    },

    teardown: () => {
      _unsubscribe?.();
      chatSocket.disconnect();
      set({
        conversations: [],
        messages: {},
        activeConversationId: null,
        typingUsers: {},
        presenceByUser: {},
        conversationsLoaded: false,
      });
    },

    // ── loadConversations ──────────────────────────────────────────
    loadConversations: async () => {
      try {
        // Single API call: backend returns ConversationResponse[]
        const raw = await conversationApi.list();
        const convs = Array.isArray(raw) ? raw : [];
        const presenceByUser: Record<string, PresenceEntry> = {};
        for (const c of convs) {
          if (c.other_user_id) {
            presenceByUser[c.other_user_id] = {
              is_online: Boolean(c.is_online),
              last_seen: c.last_seen ?? null,
            };
          }
        }
        set((s) => ({
          conversations: convs,
          presenceByUser: { ...presenceByUser, ...s.presenceByUser },
          conversationsLoaded: true,
        }));
      } catch {
        set({ conversationsLoaded: true });
      }
    },

    // ── setActiveConversation ──────────────────────────────────────
    setActiveConversation: async (id: string | null) => {
      set({ activeConversationId: id });
      if (!id) return;
      chatSocket.sendMessageRead(id);

      // Load messages if not already cached
      if (!get().messages[id]) {
        await get().loadMessages(id);
      }
    },

    // ── loadMessages ───────────────────────────────────────────────
    loadMessages: async (conversationId: string) => {
      try {
        const res = await messagesApi.getMessages(conversationId);
        set((s) => ({
          messages: {
            ...s.messages,
            [conversationId]: res?.messages ?? [],
          },
        }));
      } catch {
        set((s) => ({
          messages: { ...s.messages, [conversationId]: [] },
        }));
      }
    },

    // ── sendMessage ────────────────────────────────────────────────
    sendMessage: (conversationId: string, content: string) => {
      const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2)}`;

      // Optimistic message
      const optimistic: Message = {
        id: tempId,
        conversation_id: conversationId,
        sender_id: "me",            // will be replaced by ack
        content,
        message_type: "text",
        created_at: new Date().toISOString(),
        is_deleted: false,
        pending: true,
        temp_id: tempId,
      };

      const sent = chatSocket.sendMessage(conversationId, content, tempId);
      const entry: Message = sent
        ? optimistic
        : { ...optimistic, pending: false, failed: true };

      set((s) => ({
        messages: {
          ...s.messages,
          [conversationId]: [...(s.messages[conversationId] ?? []), entry],
        },
      }));
    },

    // ── addConversation ────────────────────────────────────────────
    addConversation: (conv: Conversation) => {
      set((s) => {
        const nextPresence = conv.other_user_id
          ? {
              ...s.presenceByUser,
              [conv.other_user_id]: {
                is_online: Boolean(conv.is_online),
                last_seen: conv.last_seen ?? null,
              },
            }
          : s.presenceByUser;
        if (s.conversations.find((c) => c.id === conv.id)) {
          return { presenceByUser: nextPresence };
        }
        return {
          presenceByUser: nextPresence,
          conversations: [conv, ...s.conversations],
        };
      });
    },
  };
});
