import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type {
  ApiResponse,
  AuthResponse,
  LoginPayload,
  SignupPayload,
  User,
} from "@/types";

export const authService = {
  async login(payload: LoginPayload): Promise<AuthResponse> {
    const { data } = await apiClient.post<ApiResponse<AuthResponse>>(
      API_ENDPOINTS.AUTH.LOGIN,
      payload
    );
    return data.data;
  },

  async signup(payload: SignupPayload): Promise<AuthResponse> {
    const { data } = await apiClient.post<ApiResponse<AuthResponse>>(
      API_ENDPOINTS.AUTH.SIGNUP,
      payload
    );
    return data.data;
  },

  async getCurrentUser(): Promise<User> {
    const { data } = await apiClient.get<ApiResponse<User>>(API_ENDPOINTS.AUTH.ME);
    return data.data;
  },

  async logout(): Promise<void> {
    await apiClient.post(API_ENDPOINTS.AUTH.LOGOUT);
  },
};
