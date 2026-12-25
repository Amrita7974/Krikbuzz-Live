import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { AskMatchResponse } from "@/types";

export const askMatchService = {
  async ask(matchId: string, question: string): Promise<AskMatchResponse> {
    const { data } = await apiClient.post<AskMatchResponse>(
      API_ENDPOINTS.MATCHES.ASK(matchId),
      { question }
    );
    return data;
  },
};
