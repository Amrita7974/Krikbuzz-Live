import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type {
  CommentaryHistoryResponse,
  InningsSummariesResponse,
} from "@/types";

export const commentaryService = {
  async getCommentary(
    matchId: string,
    limit = 50
  ): Promise<CommentaryHistoryResponse> {
    const { data } = await apiClient.get<CommentaryHistoryResponse>(
      API_ENDPOINTS.MATCHES.COMMENTARY(matchId),
      { params: { limit } }
    );
    return data;
  },

  async getSummaries(matchId: string): Promise<InningsSummariesResponse> {
    const { data } = await apiClient.get<InningsSummariesResponse>(
      API_ENDPOINTS.MATCHES.SUMMARIES(matchId)
    );
    return data;
  },
};
