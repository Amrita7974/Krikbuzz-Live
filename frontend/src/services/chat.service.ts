import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { ApiResponse, ChatMessage } from "@/types";

export const chatService = {
  async getMessages(matchId: string): Promise<ChatMessage[]> {
    const { data } = await apiClient.get<ApiResponse<ChatMessage[]>>(
      API_ENDPOINTS.MATCHES.CHAT(matchId)
    );
    return data.data;
  },

  async postMessage(matchId: string, content: string): Promise<ChatMessage> {
    const { data } = await apiClient.post<ApiResponse<ChatMessage>>(
      API_ENDPOINTS.MATCHES.CHAT(matchId),
      { content }
    );
    return data.data;
  },
};
