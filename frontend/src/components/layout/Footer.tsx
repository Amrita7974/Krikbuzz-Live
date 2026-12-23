import Link from "next/link";
import { APP_NAME, ROUTES } from "@/constants";

export function Footer() {
  return (
    <footer className="mt-auto border-t border-border bg-canvas">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-3 px-4 py-6 text-xs text-text-muted sm:flex-row sm:items-center sm:px-6 lg:px-8">
        <p>
          <span className="font-semibold text-text-secondary">{APP_NAME}</span>{" "}
          — Real-time cricket intelligence platform.
        </p>
        <div className="flex items-center gap-4">
          <Link href={ROUTES.HOME} className="hover:text-text-primary transition-colors">
            Matches
          </Link>
          <Link href={ROUTES.LOGIN} className="hover:text-text-primary transition-colors">
            Log in
          </Link>
          <Link href={ROUTES.SIGNUP} className="hover:text-text-primary transition-colors">
            Sign up
          </Link>
        </div>
      </div>
    </footer>
  );
}
