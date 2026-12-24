"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { ROUTES } from "@/constants";
import { useAuthStore, useUIStore } from "@/store";

export function useAuth() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const isHydrated = useAuthStore((state) => state.isHydrated);
  const isLoading = useAuthStore((state) => state.isLoading);
  const clearSession = useAuthStore((state) => state.clearSession);
  const setMobileNavOpen = useUIStore((state) => state.setMobileNavOpen);

  // Client-side logout clears the stored Bearer token and disconnects WebSockets.
  // Because auth is stateless JWT without a server-side revocation list, existing
  // tokens remain valid until their configured expiration.
  const logout = useCallback(
    (redirectTo: string = ROUTES.LOGIN) => {
      clearSession();
      setMobileNavOpen(false);
      toast.success("Signed out");
      router.replace(redirectTo);
    },
    [clearSession, setMobileNavOpen, router]
  );

  return {
    user,
    token,
    isHydrated,
    isLoading,
    isAuthenticated: Boolean(user && token),
    logout,
  };
}
