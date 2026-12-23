import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { ApiResponse, Prediction, SubmitPredictionPayload } from "@/types";

export const predictionService = {
  async getMyPredictions(matchId: string): Promise<Prediction[]> {
    const { data } = await apiClient.get<ApiResponse<Prediction[]>>(
      API_ENDPOINTS.MATCHES.PREDICTIONS(matchId)
    );
    return data.data;
  },

  async submitPrediction(
    matchId: string,
    payload: SubmitPredictionPayload
  ): Promise<Prediction> {
    const { data } = await apiClient.post<ApiResponse<Prediction>>(
      API_ENDPOINTS.MATCHES.PREDICTIONS(matchId),
      payload
    );
    return data.data;
  },
};
