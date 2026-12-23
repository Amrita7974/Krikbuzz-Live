import type { Metadata } from "next";
import { SignupForm } from "@/components/auth";

export const metadata: Metadata = {
  title: "Sign up",
  description: "Create a Krikbuzz Live fan or admin account.",
};

export default function SignupPage() {
  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-7xl items-center justify-center px-4 py-12 sm:px-6 lg:px-8">
      <SignupForm />
    </div>
  );
}
