"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlus } from "lucide-react";
import toast from "react-hot-toast";
import { ROUTES } from "@/constants";
import { useAuth } from "@/hooks";
import { authService } from "@/services";
import { useAuthStore } from "@/store";
import type { ApiError } from "@/types";
import { signupSchema, type SignupFormValues } from "@/utils";
import { Button, Card, CardContent, Input } from "@/components/common";

export function SignupForm() {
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
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
    },
  });

  const onSubmit = async (values: SignupFormValues) => {
    setFormError(null);
    try {
      const response = await authService.signup({
        name: values.name,
        email: values.email,
        password: values.password,
      });
      setSession(response.user, response.token);
      toast.success("Account created");
      router.replace(ROUTES.HOME);
    } catch (error) {
      const apiError = error as ApiError;
      if (apiError.details?.name?.[0]) {
        setError("name", { message: apiError.details.name[0] });
      }
      if (apiError.details?.email?.[0]) {
        setError("email", { message: apiError.details.email[0] });
      }
      if (apiError.details?.password?.[0]) {
        setError("password", { message: apiError.details.password[0] });
      }
      const message = apiError.message || "Unable to create account.";
      setFormError(message);
      toast.error(message);
    }
  };

  return (
    <Card className="w-full max-w-md">
      <CardContent className="p-6 sm:p-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">
            Create your account
          </h1>
          <p className="mt-1.5 text-sm text-text-secondary">
            Join match rooms to predict overs, climb the leaderboard, and chat live.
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
            label="Full name"
            type="text"
            autoComplete="name"
            placeholder="Your name"
            disabled={isSubmitting}
            error={errors.name?.message}
            {...register("name")}
          />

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
            autoComplete="new-password"
            placeholder="Minimum 8 characters"
            disabled={isSubmitting}
            error={errors.password?.message}
            {...register("password")}
          />

          <Input
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            placeholder="Re-enter your password"
            disabled={isSubmitting}
            error={errors.confirmPassword?.message}
            {...register("confirmPassword")}
          />

          <Button
            type="submit"
            size="lg"
            isLoading={isSubmitting}
            className="w-full mt-2"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {isSubmitting ? "Creating account..." : "Create account"}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-text-secondary">
          Already have an account?{" "}
          <Link
            href={ROUTES.LOGIN}
            className="font-medium text-accent hover:text-green-400 transition-colors"
          >
            Sign in
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
