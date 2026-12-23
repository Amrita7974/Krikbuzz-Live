import { Suspense } from "react";
import type { Metadata } from "next";
import { Card, CardContent, Skeleton } from "@/components/common";
import { MatchCentre } from "@/components/match";

export const metadata: Metadata = {
  title: "Match Centre",
  description: "Live cricket scoreboard, commentary, predictions, leaderboard, chat, and AI insights.",
};

interface MatchPageProps {
  params: Promise<{ id: string }>;
}

async function MatchCentreLoader({ params }: MatchPageProps) {
  const { id } = await params;
  return <MatchCentre matchId={id} />;
}

function MatchCentreFallback() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <Skeleton className="h-5 w-28" />
      <Card>
        <CardContent className="space-y-3 p-6">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-7 w-72" />
          <Skeleton className="h-4 w-56" />
        </CardContent>
      </Card>
      <Skeleton className="h-11 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export default function MatchPage({ params }: MatchPageProps) {
  return (
    <Suspense fallback={<MatchCentreFallback />}>
      <MatchCentreLoader params={params} />
    </Suspense>
  );
}
