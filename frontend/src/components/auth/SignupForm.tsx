"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlus } from "lucide-react";
import toast from "react-hot-toast";
import { ROUTES } from "@/constants";
import { authService } from "@/services";
import { useAuthStore } from "@/store";
import type { ApiError } from "@/types";
import { signupSchema, type SignupFormValues } from "@/utils";
import { Button, Card, CardContent, Input } from "@/components/common";

export function SignupForm() {
  const router = useRouter();
  const setSession = useAuthStore((state) => state.setSession);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
      role: "fan",
    },
  });

  const onSubmit = async (values: SignupFormValues) => {
    try {
      const response = await authService.signup({
        name: values.name,
        email: values.email,
        password: values.password,
        role: values.role,
      });
      setSession(response.user, response.token);
      toast.success("Account created");
      router.push(ROUTES.HOME);
    } catch (error) {
      const apiError = error as ApiError;
      toast.error(apiError.message || "Unable to create account.");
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
          <Input
            label="Full name"
            type="text"
            autoComplete="name"
            placeholder="Your name"
            error={errors.name?.message}
            {...register("name")}
          />

          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            error={errors.email?.message}
            {...register("email")}
          />

          <div className="space-y-1.5">
            <label
              htmlFor="role"
              className="block text-sm font-medium text-text-primary"
            >
              Account role
            </label>
            <select
              id="role"
              className="h-10 w-full rounded-lg border border-border bg-canvas px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:border-accent"
              {...register("role")}
            >
              <option value="fan">Fan</option>
              <option value="admin">Admin</option>
            </select>
            {errors.role && (
              <p role="alert" className="text-xs text-red-400">
                {errors.role.message}
              </p>
            )}
          </div>

          <Input
            label="Password"
            type="password"
            autoComplete="new-password"
            placeholder="Minimum 8 characters"
            error={errors.password?.message}
            {...register("password")}
          />

          <Input
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            placeholder="Re-enter your password"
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
            Create account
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
