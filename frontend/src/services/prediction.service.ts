import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type { Prediction, SubmitPredictionPayload } from "@/types";

interface PredictionsListResponse {
  predictions: Prediction[];
}

interface PredictionItemResponse {
  prediction: Prediction;
}

export const predictionService = {
  async getMyPredictions(matchId: string): Promise<Prediction[]> {
    const { data } = await apiClient.get<PredictionsListResponse>(
      API_ENDPOINTS.MATCHES.PREDICTIONS(matchId)
    );
    return data.predictions;
  },

  async submitPrediction(
    matchId: string,
    payload: SubmitPredictionPayload
  ): Promise<Prediction> {
    const { data } = await apiClient.post<PredictionItemResponse>(
      API_ENDPOINTS.MATCHES.PREDICTIONS(matchId),
      payload
    );
    return data.prediction;
  },
};
