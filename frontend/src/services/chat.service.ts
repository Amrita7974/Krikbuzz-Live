import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { ChatMessage } from "@/types";

interface ChatMessagesResponse {
  messages: ChatMessage[];
}

interface ChatMessageResponse {
  message: ChatMessage;
}

export const chatService = {
  async getMessages(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const { data } = await apiClient.get<ChatMessagesResponse>(
      API_ENDPOINTS.MATCHES.CHAT(matchId),
      { params: { limit } }
    );
    return data.messages;
  },

  async postMessage(matchId: string, text: string): Promise<ChatMessage> {
    const { data } = await apiClient.post<ChatMessageResponse>(
      API_ENDPOINTS.MATCHES.CHAT(matchId),
      { text }
    );
    return data.message;
  },
};
