"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, MapPin, Radio } from "lucide-react";
import { MATCH_TABS, ROUTES } from "@/constants";
import { useMatchRoom } from "@/hooks";
import {
  chatService,
  commentaryService,
  leaderboardService,
  matchService,
  predictionService,
} from "@/services";
import { getSocket } from "@/lib/socket";
import { useAuthStore, useMatchStore, useUIStore } from "@/store";
import type { ApiError, Prediction } from "@/types";
import { ballToCommentaryEntry, cn, formatMatchDateTime } from "@/utils";
import { AskMatchPanel } from "@/components/ask-match";
import { FanChatPanel } from "@/components/chat";
import {
  CommentaryPanel,
  InningsSummaryPanel,
} from "@/components/commentary";
import {
  Badge,
  Card,
  CardContent,
  ConnectionBadge,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@/components/common";
import { LeaderboardPanel } from "@/components/leaderboard";
import { PredictionsPanel } from "@/components/predictions";
import { ScoreboardPanel } from "@/components/scoreboard";

interface MatchCentreProps {
  matchId: string;
}

export function MatchCentre({ matchId }: MatchCentreProps) {
  const { connectionStatus } = useMatchRoom(matchId);
  const user = useAuthStore((state) => state.user);
  const activeMatch = useMatchStore((state) => state.activeMatch);
  const commentary = useMatchStore((state) => state.commentary);
  const commentaryAiAvailable = useMatchStore(
    (state) => state.commentaryAiAvailable
  );
  const commentaryAiMessage = useMatchStore(
    (state) => state.commentaryAiMessage
  );
  const inningsSummaries = useMatchStore((state) => state.inningsSummaries);
  const summariesAiAvailable = useMatchStore(
    (state) => state.summariesAiAvailable
  );
  const summariesMessage = useMatchStore((state) => state.summariesMessage);
  const leaderboard = useMatchStore((state) => state.leaderboard);
  const chatMessages = useMatchStore((state) => state.chatMessages);
  const setActiveMatch = useMatchStore((state) => state.setActiveMatch);
  const mergeCommentary = useMatchStore((state) => state.mergeCommentary);
  const applyAiCommentary = useMatchStore((state) => state.applyAiCommentary);
  const setCommentaryAiStatus = useMatchStore(
    (state) => state.setCommentaryAiStatus
  );
  const setInningsSummaries = useMatchStore(
    (state) => state.setInningsSummaries
  );
  const setLeaderboard = useMatchStore((state) => state.setLeaderboard);
  const setChatMessages = useMatchStore((state) => state.setChatMessages);
  const resetActiveMatch = useMatchStore((state) => state.resetActiveMatch);

  const activeTab = useUIStore((state) => state.activeMatchTab);
  const setActiveTab = useUIStore((state) => state.setActiveMatchTab);

  const [isMatchLoading, setIsMatchLoading] = useState(true);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [commentaryLoading, setCommentaryLoading] = useState(true);
  const [commentaryError, setCommentaryError] = useState<string | null>(null);
  const [summariesLoading, setSummariesLoading] = useState(true);
  const [summariesError, setSummariesError] = useState<string | null>(null);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [predictionsLoading, setPredictionsLoading] = useState(false);
  const [predictions, setPredictions] = useState<Prediction[]>([]);

  const fetchMatchData = useCallback(async () => {
    setIsMatchLoading(true);
    setMatchError(null);
    try {
      const detail = await matchService.getMatchById(matchId);
      setActiveMatch(detail);
    } catch (err) {
      const apiError = err as ApiError;
      setMatchError(apiError.message || "Unable to load match details.");
    } finally {
      setIsMatchLoading(false);
    }
  }, [matchId, setActiveMatch]);

  const fetchCommentary = useCallback(async () => {
    setCommentaryLoading(true);
    setCommentaryError(null);
    try {
      const balls = await matchService.getBallsSince(matchId, 0);
      const socket = getSocket();
      for (const ball of balls) {
        socket.updateSince(ball.seq);
      }
      mergeCommentary(balls.map(ballToCommentaryEntry));
      setCommentaryError(null);
    } catch (err) {
      const apiError = err as ApiError;
      setCommentaryError(apiError.message || "Unable to load deliveries.");
    } finally {
      setCommentaryLoading(false);
    }
  }, [matchId, mergeCommentary]);

  const fetchLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const entries = await leaderboardService.getLeaderboard(matchId);
      setLeaderboard(entries);
    } catch (err) {
      const apiError = err as ApiError;
      setLeaderboardError(apiError.message || "Unable to load leaderboard.");
    } finally {
      setLeaderboardLoading(false);
    }
  }, [matchId, setLeaderboard]);

  const fetchSummaries = useCallback(async () => {
    setSummariesLoading(true);
    setSummariesError(null);
    try {
      const payload = await commentaryService.getSummaries(matchId);
      setInningsSummaries(
        payload.summaries,
        payload.aiAvailable,
        payload.message ?? null
      );
    } catch (err) {
      const apiError = err as ApiError;
      setSummariesError(apiError.message || "Unable to load innings summaries.");
    } finally {
      setSummariesLoading(false);
    }
  }, [matchId, setInningsSummaries]);

  useEffect(() => {
    let active = true;

    matchService
      .getMatchById(matchId)
      .then((detail) => {
        if (!active) return;
        setActiveMatch(detail);
        setMatchError(null);
        setIsMatchLoading(false);
      })
      .catch((err: ApiError) => {
        if (!active) return;
        setMatchError(err.message || "Unable to load match details.");
        setIsMatchLoading(false);
      });

    matchService
      .getBallsSince(matchId, 0)
      .then((balls) => {
        if (!active) return;
        const socket = getSocket();
        for (const ball of balls) {
          socket.updateSince(ball.seq);
        }
        mergeCommentary(balls.map(ballToCommentaryEntry));
        setCommentaryError(null);
        setCommentaryLoading(false);
      })
      .catch((err: ApiError) => {
        if (!active) return;
        setCommentaryError(err.message || "Unable to load deliveries.");
        setCommentaryLoading(false);
      });

    leaderboardService
      .getLeaderboard(matchId)
      .then((entries) => {
        if (!active) return;
        setLeaderboard(entries);
        setLeaderboardError(null);
        setLeaderboardLoading(false);
      })
      .catch((err: ApiError) => {
        if (!active) return;
        setLeaderboardError(err.message || "Unable to load leaderboard.");
        setLeaderboardLoading(false);
      });

    chatService
      .getMessages(matchId)
      .then((messages) => {
        if (!active) return;
        setChatMessages(messages);
      })
      .catch(() => {
        if (!active) return;
        setChatMessages([]);
      });

    // Non-blocking AI commentary history & availability fetch.
    commentaryService
      .getCommentary(matchId, 50)
      .then((payload) => {
        if (!active) return;
        setCommentaryAiStatus(payload.aiAvailable, payload.message ?? null);
        for (const item of payload.commentary) {
          applyAiCommentary(item);
        }
      })
      .catch(() => {
        if (!active) return;
        setCommentaryAiStatus(false, "Unable to reach AI commentary service.");
      });

    // Non-blocking AI innings summaries fetch.
    commentaryService
      .getSummaries(matchId)
      .then((payload) => {
        if (!active) return;
        setInningsSummaries(
          payload.summaries,
          payload.aiAvailable,
          payload.message ?? null
        );
        setSummariesError(null);
        setSummariesLoading(false);
      })
      .catch((err: ApiError) => {
        if (!active) return;
        setSummariesError(err.message || "Unable to load innings summaries.");
        setSummariesLoading(false);
      });

    return () => {
      active = false;
      resetActiveMatch();
    };
  }, [
    matchId,
    setActiveMatch,
    mergeCommentary,
    applyAiCommentary,
    setCommentaryAiStatus,
    setInningsSummaries,
    setLeaderboard,
    setChatMessages,
    resetActiveMatch,
  ]);

  useEffect(() => {
    if (!user || user.role !== "fan") {
      return;
    }
    let active = true;
    predictionService
      .getMyPredictions(matchId)
      .then((items) => {
        if (active) {
          setPredictions(items);
          setPredictionsLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setPredictionsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [matchId, user]);

  const visiblePredictions = user?.role === "fan" ? predictions : [];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={ROUTES.HOME}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All matches
        </Link>
        <ConnectionBadge status={connectionStatus} />
      </div>

      {isMatchLoading ? (
        <Card>
          <CardContent className="space-y-3 p-6">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-7 w-72" />
            <Skeleton className="h-4 w-56" />
          </CardContent>
        </Card>
      ) : matchError ? (
        <ErrorState
          title="Match feed unavailable"
          message={matchError}
          onRetry={fetchMatchData}
        />
      ) : !activeMatch ? (
        <EmptyState
          icon={Radio}
          title="Match not found"
          description="No match details were returned for this identifier."
        />
      ) : (
        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={activeMatch.status === "live" ? "live" : "neutral"} pulse={activeMatch.status === "live"}>
                    {activeMatch.status.toUpperCase()}
                  </Badge>
                  <Badge variant="neutral">{activeMatch.format}</Badge>
                  <span className="text-xs text-text-muted">{activeMatch.seriesName}</span>
                </div>
                <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-text-primary">
                  {activeMatch.title}
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                    {activeMatch.venue}
                  </span>
                  <span>{formatMatchDateTime(activeMatch.startTime)}</span>
                </div>
              </div>
              {activeMatch.tossNote && (
                <p className="rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-text-secondary">
                  {activeMatch.tossNote}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div
        role="tablist"
        aria-label="Match centre sections"
        className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1"
      >
        {MATCH_TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer",
              activeTab === tab.id
                ? "bg-accent text-canvas font-semibold"
                : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {activeTab === "scoreboard" &&
          (activeMatch ? (
            <ScoreboardPanel match={activeMatch} />
          ) : (
            <EmptyState
              icon={Radio}
              title="Scoreboard unavailable"
              description="Connect the backend API to display live scores, batters, bowlers, and run-rate charts for this match."
            />
          ))}

        {activeTab === "commentary" && (
          <CommentaryPanel
            entries={commentary}
            isLoading={commentaryLoading}
            error={commentaryError}
            aiAvailable={commentaryAiAvailable}
            aiMessage={commentaryAiMessage}
            onRetry={fetchCommentary}
          />
        )}

        {activeTab === "summary" && (
          <InningsSummaryPanel
            summaries={inningsSummaries}
            isLoading={summariesLoading}
            error={summariesError}
            aiAvailable={summariesAiAvailable}
            message={summariesMessage}
            onRetry={fetchSummaries}
          />
        )}

        {activeTab === "predictions" && (
          <PredictionsPanel
            matchId={matchId}
            match={activeMatch}
            predictions={visiblePredictions}
            isLoading={predictionsLoading}
            onSubmitted={(saved) =>
              setPredictions((prev) => [
                saved,
                ...prev.filter((item) => item.id !== saved.id),
              ])
            }
          />
        )}

        {activeTab === "leaderboard" && (
          <LeaderboardPanel
            entries={leaderboard}
            isLoading={leaderboardLoading}
            error={leaderboardError}
            onRetry={fetchLeaderboard}
          />
        )}

        {activeTab === "chat" && (
          <FanChatPanel matchId={matchId} messages={chatMessages} />
        )}

        {activeTab === "ask-match" && <AskMatchPanel matchId={matchId} />}
      </div>
    </div>
  );
}
