"use client";

import { useCallback, useEffect, useState } from "react";
import { Radio, RefreshCw } from "lucide-react";
import { matchService } from "@/services";
import { useMatchStore } from "@/store";
import type { ApiError, MatchStatus } from "@/types";
import { cn } from "@/utils";
import {
  Button,
  EmptyState,
  ErrorState,
  MatchCardSkeleton,
} from "@/components/common";
import { MatchCard } from "./MatchCard";

type FilterOption = "all" | MatchStatus;

const filterOptions: { id: FilterOption; label: string }[] = [
  { id: "all", label: "All" },
  { id: "live", label: "Live" },
  { id: "upcoming", label: "Upcoming" },
  { id: "completed", label: "Completed" },
];

export function MatchListSection() {
  const matches = useMatchStore((state) => state.matches);
  const setMatches = useMatchStore((state) => state.setMatches);
  const [filter, setFilter] = useState<FilterOption>("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMatches = useCallback(
    async (selectedFilter: FilterOption) => {
      setIsLoading(true);
      setError(null);
      try {
        const data = await matchService.getMatches(
          selectedFilter === "all" ? undefined : { status: selectedFilter }
        );
        setMatches(data);
      } catch (err) {
        const apiError = err as ApiError;
        setMatches([]);
        setError(apiError.message || "Unable to fetch matches from the API.");
      } finally {
        setIsLoading(false);
      }
    },
    [setMatches]
  );

  useEffect(() => {
    let active = true;

    matchService
      .getMatches(filter === "all" ? undefined : { status: filter })
      .then((data) => {
        if (!active) return;
        setMatches(data);
        setError(null);
        setIsLoading(false);
      })
      .catch((err: ApiError) => {
        if (!active) return;
        setMatches([]);
        setError(err.message || "Unable to fetch matches from the API.");
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [filter, setMatches]);

  const handleFilterChange = (nextFilter: FilterOption) => {
    if (nextFilter === filter) return;
    setIsLoading(true);
    setError(null);
    setFilter(nextFilter);
  };

  return (
    <section aria-labelledby="matches-heading" className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            id="matches-heading"
            className="text-xl font-bold tracking-tight text-text-primary"
          >
            Match Centre
          </h2>
          <p className="mt-0.5 text-sm text-text-secondary">
            Live fixtures served directly from your configured backend API.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Filter matches by status"
            className="inline-flex rounded-lg border border-border bg-surface p-1"
          >
            {filterOptions.map((option) => (
              <button
                key={option.id}
                role="tab"
                type="button"
                aria-selected={filter === option.id}
                onClick={() => handleFilterChange(option.id)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  filter === option.id
                    ? "bg-surface-elevated text-text-primary"
                    : "text-text-secondary hover:text-text-primary"
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => loadMatches(filter)}
            disabled={isLoading}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", isLoading && "animate-spin")}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <MatchCardSkeleton key={index} />
          ))}
        </div>
      ) : error ? (
        <ErrorState
          title="Backend API not reachable"
          message={error}
          onRetry={() => loadMatches(filter)}
        />
      ) : matches.length === 0 ? (
        <EmptyState
          icon={Radio}
          title="No matches found"
          description="There are no matches for this filter right now. Once the backend publishes live or upcoming fixtures, they will appear here automatically."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {matches.map((match) => (
            <MatchCard key={match.id} match={match} />
          ))}
        </div>
      )}
    </section>
  );
}
