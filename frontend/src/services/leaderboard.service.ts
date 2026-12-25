import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { LeaderboardEntry } from "@/types";

interface LeaderboardResponse {
  leaderboard: LeaderboardEntry[];
}

export const leaderboardService = {
  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const { data } = await apiClient.get<LeaderboardResponse>(
      API_ENDPOINTS.MATCHES.LEADERBOARD(matchId)
    );
    return data.leaderboard;
  },
};
