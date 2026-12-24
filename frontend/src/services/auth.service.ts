import { API_ENDPOINTS } from "@/constants";
import { apiClient } from "@/lib/api";
import type {
  AuthResponse,
  CurrentUserResponse,
  LoginPayload,
  SignupPayload,
  User,
} from "@/types";

export const authService = {
  async login(payload: LoginPayload): Promise<AuthResponse> {
    const { data } = await apiClient.post<AuthResponse>(
      API_ENDPOINTS.AUTH.LOGIN,
      {
        email: payload.email.trim().toLowerCase(),
        password: payload.password,
      }
    );
    return data;
  },

  async signup(payload: SignupPayload): Promise<AuthResponse> {
    // Explicitly send only name, email, and password — never a role field.
    const { data } = await apiClient.post<AuthResponse>(
      API_ENDPOINTS.AUTH.SIGNUP,
      {
        name: payload.name.trim(),
        email: payload.email.trim().toLowerCase(),
        password: payload.password,
      }
    );
    return data;
  },

  async getCurrentUser(): Promise<User> {
    const { data } = await apiClient.get<CurrentUserResponse>(
      API_ENDPOINTS.AUTH.ME
    );
    return data.user;
  },
};
