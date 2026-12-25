import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { BallRecord, MatchDetail, MatchStatus, MatchSummary } from "@/types";

export interface MatchListFilters {
  status?: MatchStatus;
}

interface MatchesListResponse {
  matches: MatchSummary[];
}

interface MatchDetailResponse {
  match: MatchDetail;
}

interface BallsResponse {
  balls: BallRecord[];
}

export const matchService = {
  async getMatches(filters?: MatchListFilters): Promise<MatchSummary[]> {
    const { data } = await apiClient.get<MatchesListResponse>(
      API_ENDPOINTS.MATCHES.LIST,
      { params: filters }
    );
    return data.matches;
  },

  async getMatchById(matchId: string): Promise<MatchDetail> {
    const { data } = await apiClient.get<MatchDetailResponse>(
      API_ENDPOINTS.MATCHES.DETAIL(matchId)
    );
    return data.match;
  },

  async getBallsSince(matchId: string, since = 0): Promise<BallRecord[]> {
    const safeSince = Number.isSafeInteger(since) && since >= 0 ? since : 0;
    const { data } = await apiClient.get<BallsResponse>(
      API_ENDPOINTS.MATCHES.BALLS(matchId),
      { params: { since: safeSince } }
    );
    return data.balls;
  },
};
