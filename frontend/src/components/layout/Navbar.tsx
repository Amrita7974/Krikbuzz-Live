"use client";

import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Menu, ShieldCheck, User as UserIcon, X } from "lucide-react";
import toast from "react-hot-toast";
import { APP_NAME, ROUTES } from "@/constants";
import { useMounted } from "@/hooks";
import { authService } from "@/services";
import { useAuthStore, useMatchStore, useUIStore } from "@/store";
import { cn } from "@/utils";
import { Badge, Button, ConnectionBadge } from "@/components/common";

const navItems = [
  { href: ROUTES.HOME, label: "Live Matches" },
  { href: `${ROUTES.HOME}#features`, label: "Platform" },
] as const;

function DesktopNavLinks() {
  const pathname = usePathname();

  return (
    <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
      {navItems.map((item) => {
        const isActive = item.href === ROUTES.HOME && pathname === ROUTES.HOME;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
              isActive
                ? "bg-surface-elevated text-text-primary"
                : "text-text-secondary hover:bg-surface-elevated/60 hover:text-text-primary"
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function DesktopNavLinksFallback() {
  return (
    <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
      {navItems.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="rounded-lg px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-elevated/60 hover:text-text-primary"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

export function Navbar() {
  const mounted = useMounted();
  const user = useAuthStore((state) => state.user);
  const clearSession = useAuthStore((state) => state.clearSession);
  const connectionStatus = useMatchStore((state) => state.connectionStatus);
  const isMobileNavOpen = useUIStore((state) => state.isMobileNavOpen);
  const toggleMobileNav = useUIStore((state) => state.toggleMobileNav);
  const setMobileNavOpen = useUIStore((state) => state.setMobileNavOpen);

  const handleLogout = async () => {
    try {
      await authService.logout();
    } catch {
      // Clear local session even if backend logout endpoint is unavailable
    } finally {
      clearSession();
      setMobileNavOpen(false);
      toast.success("Signed out");
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-canvas/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6">
          <Link
            href={ROUTES.HOME}
            onClick={() => setMobileNavOpen(false)}
            className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            <Image
              src="/icons/krikbuzz-mark.svg"
              alt=""
              width={32}
              height={32}
              priority
              className="h-8 w-8"
            />
            <span className="text-base font-bold tracking-tight text-text-primary">
              {APP_NAME}
            </span>
          </Link>

          <Suspense fallback={<DesktopNavLinksFallback />}>
            <DesktopNavLinks />
          </Suspense>
        </div>

        <div className="hidden md:flex items-center gap-3">
          {mounted && connectionStatus !== "idle" && (
            <ConnectionBadge status={connectionStatus} />
          )}

          {mounted && user ? (
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5">
                {user.role === "admin" ? (
                  <ShieldCheck className="h-4 w-4 text-accent" aria-hidden="true" />
                ) : (
                  <UserIcon className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                )}
                <span className="text-sm font-medium text-text-primary">
                  {user.name}
                </span>
                <Badge variant={user.role === "admin" ? "accent" : "neutral"}>
                  {user.role}
                </Badge>
              </div>
              <Button variant="ghost" size="sm" onClick={handleLogout}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign out
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href={ROUTES.LOGIN}
                className="inline-flex h-9 items-center rounded-lg px-3.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary"
              >
                Log in
              </Link>
              <Link
                href={ROUTES.SIGNUP}
                className="inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-sm font-semibold text-canvas transition-colors hover:bg-accent-hover"
              >
                Sign up
              </Link>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={toggleMobileNav}
          aria-expanded={isMobileNavOpen}
          aria-controls="mobile-navigation"
          aria-label={isMobileNavOpen ? "Close menu" : "Open menu"}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface text-text-primary md:hidden"
        >
          {isMobileNavOpen ? (
            <X className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Menu className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {isMobileNavOpen && (
        <div
          id="mobile-navigation"
          className="border-t border-border bg-surface px-4 py-4 md:hidden"
        >
          <nav aria-label="Mobile" className="flex flex-col gap-1">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg px-3 py-2 text-sm font-medium text-text-secondary hover:bg-surface-elevated hover:text-text-primary"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="mt-4 border-t border-border pt-4">
            {mounted && user ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-text-primary">
                    {user.name}
                  </span>
                  <Badge variant={user.role === "admin" ? "accent" : "neutral"}>
                    {user.role}
                  </Badge>
                </div>
                <Button variant="ghost" size="sm" onClick={handleLogout}>
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href={ROUTES.LOGIN}
                  onClick={() => setMobileNavOpen(false)}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-border bg-surface-elevated text-sm font-medium text-text-primary"
                >
                  Log in
                </Link>
                <Link
                  href={ROUTES.SIGNUP}
                  onClick={() => setMobileNavOpen(false)}
                  className="inline-flex h-10 items-center justify-center rounded-lg bg-accent text-sm font-semibold text-canvas"
                >
                  Sign up
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
