"use client";

import { useEffect, type ReactNode } from "react";
import { Toaster } from "react-hot-toast";
import { authService } from "@/services";
import { useAuthStore } from "@/store";

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  const hydrate = useAuthStore((state) => state.hydrate);
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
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
        if (!cancelled) setUser(fetchedUser);
      })
      .catch(() => {
        if (!cancelled) clearSession();
      });

    return () => {
      cancelled = true;
    };
  }, [token, user, setUser, clearSession]);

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
