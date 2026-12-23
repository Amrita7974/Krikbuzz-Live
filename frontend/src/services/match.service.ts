import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { ApiResponse, MatchDetail, MatchStatus, MatchSummary } from "@/types";

export interface MatchListFilters {
  status?: MatchStatus;
}

export const matchService = {
  async getMatches(filters?: MatchListFilters): Promise<MatchSummary[]> {
    const { data } = await apiClient.get<ApiResponse<MatchSummary[]>>(
      API_ENDPOINTS.MATCHES.LIST,
      { params: filters }
    );
    return data.data;
  },

  async getMatchById(matchId: string): Promise<MatchDetail> {
    const { data } = await apiClient.get<ApiResponse<MatchDetail>>(
      API_ENDPOINTS.MATCHES.DETAIL(matchId)
    );
    return data.data;
  },
};
