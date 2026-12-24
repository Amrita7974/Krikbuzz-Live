"use client";

import { useEffect, type ReactNode } from "react";
import { Toaster } from "react-hot-toast";
import { authService } from "@/services";
import { useAuthStore } from "@/store";
import type { ApiError } from "@/types";

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  const hydrate = useAuthStore((state) => state.hydrate);
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const setLoading = useAuthStore((state) => state.setLoading);
  const clearSession = useAuthStore((state) => state.clearSession);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!token || user) return;

    let cancelled = false;

    authService
      .getCurrentUser()
      .then((fetchedUser) => {
        if (!cancelled) {
          setUser(fetchedUser);
        }
      })
      .catch((error: ApiError) => {
        if (cancelled) return;
        // Clear expired, invalid, or revoked-user tokens immediately.
        if (error.status === 401 || error.status === 403) {
          clearSession();
          return;
        }
        // Keep unverified user null on transient network failures without discarding the token.
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, user, setUser, setLoading, clearSession]);

  return (
    <>
      {children}
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 3500,
          style: {
            background: "#0d1524",
            color: "#f1f5f9",
            border: "1px solid #1d2b44",
            borderRadius: "10px",
            fontSize: "14px",
          },
          success: {
            iconTheme: {
              primary: "#22c55e",
              secondary: "#060b14",
            },
          },
          error: {
            iconTheme: {
              primary: "#ef4444",
              secondary: "#060b14",
            },
          },
        }}
      />
    </>
  );
}
