import { create } from "zustand";
import { STORAGE_KEYS } from "@/constants";
import { disconnectSocket } from "@/lib/socket";
import type { User } from "@/types";

interface AuthState {
  user: User | null;
  token: string | null;
  isHydrated: boolean;
  isLoading: boolean;
  setSession: (user: User, token: string) => void;
  setUser: (user: User | null) => void;
  setLoading: (isLoading: boolean) => void;
  hydrate: () => void;
  clearSession: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  token: null,
  isHydrated: false,
  isLoading: false,

  setSession: (user, token) => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, token);
      } catch {
        // Ignore storage write failures (e.g., private mode quotas)
      }
    }
    set({ user, token, isHydrated: true, isLoading: false });
  },

  setUser: (user) => set({ user, isLoading: false }),

  setLoading: (isLoading) => set({ isLoading }),

  hydrate: () => {
    if (typeof window === "undefined") {
      set({ isHydrated: true, isLoading: false });
      return;
    }
    let storedToken: string | null = null;
    try {
      storedToken = window.localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    } catch {
      storedToken = null;
    }
    set({
      token: storedToken,
      isHydrated: true,
      isLoading: Boolean(storedToken),
    });
  },

  clearSession: () => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
      } catch {
        // Ignore storage removal errors
      }
    }
    disconnectSocket();
    set({ user: null, token: null, isHydrated: true, isLoading: false });
  },
}));
