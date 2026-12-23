import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { ApiResponse, CommentaryEntry, PaginatedResponse } from "@/types";

export const commentaryService = {
  async getCommentary(
    matchId: string,
    page = 1,
    limit = 30
  ): Promise<PaginatedResponse<CommentaryEntry>> {
    const { data } = await apiClient.get<
      ApiResponse<PaginatedResponse<CommentaryEntry>>
    >(API_ENDPOINTS.MATCHES.COMMENTARY(matchId), { params: { page, limit } });
    return data.data;
  },
};
