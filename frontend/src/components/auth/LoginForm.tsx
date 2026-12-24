"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LogIn } from "lucide-react";
import toast from "react-hot-toast";
import { ROUTES } from "@/constants";
import { useAuth } from "@/hooks";
import { authService } from "@/services";
import { useAuthStore } from "@/store";
import type { ApiError } from "@/types";
import { loginSchema, type LoginFormValues } from "@/utils";
import { Button, Card, CardContent, Input } from "@/components/common";

export function LoginForm() {
  const router = useRouter();
  const { isAuthenticated, isHydrated } = useAuth();
  const setSession = useAuthStore((state) => state.setSession);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isHydrated && isAuthenticated) {
      router.replace(ROUTES.HOME);
    }
  }, [isHydrated, isAuthenticated, router]);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const onSubmit = async (values: LoginFormValues) => {
    setFormError(null);
    try {
      const response = await authService.login(values);
      setSession(response.user, response.token);
      toast.success(`Welcome back, ${response.user.name}`);
      router.replace(ROUTES.HOME);
    } catch (error) {
      const apiError = error as ApiError;
      if (apiError.details?.email?.[0]) {
        setError("email", { message: apiError.details.email[0] });
      }
      if (apiError.details?.password?.[0]) {
        setError("password", { message: apiError.details.password[0] });
      }
      const message = apiError.message || "Unable to sign in.";
      setFormError(message);
      toast.error(message);
    }
  };

  return (
    <Card className="w-full max-w-md">
      <CardContent className="p-6 sm:p-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">
            Sign in to Krikbuzz Live
          </h1>
          <p className="mt-1.5 text-sm text-text-secondary">
            Access live predictions, fan chat, leaderboard rankings, and Ask the Match.
          </p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-live/35 bg-live/10 px-3.5 py-2.5 text-sm text-red-300"
            >
              {formError}
            </div>
          )}

          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            disabled={isSubmitting}
            error={errors.email?.message}
            {...register("email")}
          />

          <Input
            label="Password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            disabled={isSubmitting}
            error={errors.password?.message}
            {...register("password")}
          />

          <Button
            type="submit"
            size="lg"
            isLoading={isSubmitting}
            className="w-full mt-2"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {isSubmitting ? "Signing in..." : "Sign in"}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-text-secondary">
          New to Krikbuzz Live?{" "}
          <Link
            href={ROUTES.SIGNUP}
            className="font-medium text-accent hover:text-green-400 transition-colors"
          >
            Create an account
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
