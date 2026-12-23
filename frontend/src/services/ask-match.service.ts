import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { ApiResponse, AskMatchResponse } from "@/types";

export const askMatchService = {
  async ask(matchId: string, question: string): Promise<AskMatchResponse> {
    const { data } = await apiClient.post<ApiResponse<AskMatchResponse>>(
      API_ENDPOINTS.MATCHES.ASK(matchId),
      { question }
    );
    return data.data;
  },
};
