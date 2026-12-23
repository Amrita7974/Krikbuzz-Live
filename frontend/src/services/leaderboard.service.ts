import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { ApiResponse, LeaderboardEntry } from "@/types";

export const leaderboardService = {
  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const { data } = await apiClient.get<ApiResponse<LeaderboardEntry[]>>(
      API_ENDPOINTS.MATCHES.LEADERBOARD(matchId)
    );
    return data.data;
  },
};
