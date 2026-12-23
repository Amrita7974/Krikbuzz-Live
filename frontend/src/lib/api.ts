import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { STORAGE_KEYS } from "@/constants";
import type { ApiError } from "@/types";
import { env } from "./env";

function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
  } catch {
    return null;
  }
}

export const apiClient = axios.create({
  baseURL: env.apiUrl,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

apiClient.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

interface ErrorBody {
  message?: string;
  code?: string;
  details?: Record<string, string[]>;
}

export function normalizeApiError(error: unknown): ApiError {
  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<ErrorBody>;
    const status = axiosError.response?.status ?? 0;
    const data = axiosError.response?.data;

    if (!axiosError.response) {
      return {
        status: 0,
        message: "Unable to reach the server. Confirm the backend API is running.",
        code: "NETWORK_ERROR",
      };
    }

    return {
      status,
      message: data?.message ?? axiosError.message ?? "An unexpected error occurred.",
      code: data?.code,
      details: data?.details,
    };
  }

  if (error instanceof Error) {
    return { status: 0, message: error.message };
  }

  return { status: 0, message: "An unexpected error occurred." };
}

apiClient.interceptors.response.use(
  (response) => response,
  (error) => Promise.reject(normalizeApiError(error))
);
