import { api } from "./client";
import type { MessagesResponse } from "../types";

/** GET /api/v1/message/conversations/{conversationId}/messages → { messages: MessageOut[], has_more: boolean } */
export const messagesApi = {
  getMessages: (
    conversationId: string,
    opts?: { limit?: number; before?: string }
  ) => {
    const params = new URLSearchParams();
    if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
    if (opts?.before) params.set("before", opts.before);
    const qs = params.toString();
    return api.get<MessagesResponse>(
      `api/v1/message/conversations/${conversationId}/messages${qs ? `?${qs}` : ""}`
    );
  },
};
