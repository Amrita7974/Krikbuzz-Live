import Link from "next/link";
import {
  Activity,
  MessageCircle,
  MessageSquareText,
  Sparkles,
  Target,
  Trophy,
} from "lucide-react";
import { ROUTES } from "@/constants";
import { Badge, Card } from "@/components/common";
import { MatchListSection } from "@/components/match";

const capabilities = [
  {
    icon: Activity,
    title: "Live Scoreboard",
    description: "Real-time runs, wickets, run rates, batting/bowling cards, and Recharts progression.",
  },
  {
    icon: MessageSquareText,
    title: "Ball-by-Ball Commentary",
    description: "Structured delivery updates streamed instantaneously over native WebSockets.",
  },
  {
    icon: Target,
    title: "Over Predictions",
    description: "Validated over-by-over run predictions with instant lock and scoring status.",
  },
  {
    icon: Trophy,
    title: "Live Leaderboard",
    description: "Ranked fan accuracy standings updated as each over completes.",
  },
  {
    icon: MessageCircle,
    title: "Fan Chat",
    description: "Per-match real-time conversation rooms with Fan and Admin role badges.",
  },
  {
    icon: Sparkles,
    title: "Ask the Match",
    description: "AI match intelligence interface wired for backend context-aware Q&A.",
  },
] as const;

export default function HomePage() {
  return (
    <div className="mx-auto max-w-7xl space-y-12 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
      <section className="rounded-2xl border border-border bg-surface px-6 py-10 sm:px-10 sm:py-14">
        <div className="max-w-2xl">
          <Badge variant="accent">Frontend Foundation Ready</Badge>
          <h1 className="mt-4 text-3xl font-bold tracking-tight text-text-primary sm:text-4xl lg:text-5xl">
            Every ball, insight, and prediction — live.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-text-secondary">
            Krikbuzz Live is a real-time cricket platform built for live scoring,
            ball-by-ball commentary, over predictions, fan chat, leaderboards, and
            AI match analysis.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              href={ROUTES.SIGNUP}
              className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-sm font-semibold text-canvas transition-colors hover:bg-accent-hover"
            >
              Get started
            </Link>
            <Link
              href={ROUTES.LOGIN}
              className="inline-flex h-11 items-center rounded-xl border border-border bg-surface-elevated px-5 text-sm font-medium text-text-primary transition-colors hover:border-border-strong"
            >
              Sign in
            </Link>
          </div>
        </div>
      </section>

      <MatchListSection />

      <section id="features" aria-labelledby="features-heading" className="space-y-5">
        <div>
          <h2
            id="features-heading"
            className="text-xl font-bold tracking-tight text-text-primary"
          >
            Platform Architecture
          </h2>
          <p className="mt-0.5 text-sm text-text-secondary">
            Modular frontend services prepared to connect to the Express.js and
            native WebSocket backend.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {capabilities.map(({ icon: Icon, title, description }) => (
            <Card key={title} className="p-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-accent/25 bg-accent-soft text-accent">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-sm font-semibold text-text-primary">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
                {description}
              </p>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
