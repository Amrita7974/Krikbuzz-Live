"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Loader2, Send, Sparkles } from "lucide-react";
import { askMatchService } from "@/services";
import type { ApiError, AskMatchMessage } from "@/types";
import { askMatchSchema, type AskMatchFormValues } from "@/utils";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
} from "@/components/common";

interface AskMatchPanelProps {
  matchId: string;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [messages, setMessages] = useState<AskMatchMessage[]>([]);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<AskMatchFormValues>({
    resolver: zodResolver(askMatchSchema),
    defaultValues: { question: "" },
  });

  const onSubmit = async (values: AskMatchFormValues) => {
    const createdAt = new Date().toISOString();
    setMessages((prev) => [
      ...prev,
      {
        id: `user-${prev.length + 1}`,
        role: "user",
        content: values.question,
        createdAt,
      },
    ]);
    reset();

    try {
      const response = await askMatchService.ask(matchId, values.question);
      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${prev.length + 1}`,
          role: "assistant",
          content: response.answer,
          sources: response.sources,
          answerable: response.answerable,
          createdAt: response.generatedAt,
        },
      ]);
    } catch (error) {
      const apiError = error as ApiError;
      const fallbackMessage =
        apiError.status === 503
          ? apiError.message ||
            "Ask the Match is currently unavailable because GEMINI_API_KEY is not configured."
          : apiError.status === 429
            ? apiError.message || "Rate limit exceeded. Please wait before asking again."
            : apiError.message || "Unable to get an answer right now.";

      setMessages((prev) => [
        ...prev,
        {
          id: `error-${prev.length + 1}`,
          role: "assistant",
          content: fallbackMessage,
          isError: true,
          createdAt: new Date().toISOString(),
        },
      ]);
    }
  };

  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader className="flex-wrap gap-2">
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
          Ask the Match
        </CardTitle>
        <Badge variant="accent">Grounded AI</Badge>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-4">
        <div className="max-h-96 min-h-56 overflow-y-auto rounded-lg border border-border bg-canvas/70 p-4">
          {messages.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="Ask anything grounded in match data"
              description="Ask about the current score, wickets fallen, active batters, last-over runs, sixes hit, or the latest delivery."
              className="border-0 bg-transparent py-8"
            />
          ) : (
            <ul className="space-y-3" aria-live="polite">
              {messages.map((message) => (
                <li
                  key={message.id}
                  className={
                    message.role === "user"
                      ? "ml-auto max-w-[85%] rounded-lg border border-accent/30 bg-accent-soft px-3.5 py-2.5 text-sm text-text-primary"
                      : message.isError
                        ? "mr-auto max-w-[90%] rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-sm text-text-primary"
                        : "mr-auto max-w-[90%] rounded-lg border border-border bg-surface px-3.5 py-2.5 text-sm text-text-secondary"
                  }
                >
                  {message.isError && (
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-400">
                      <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Unavailable
                    </div>
                  )}
                  {message.answerable === false && !message.isError && (
                    <div className="mb-1">
                      <Badge variant="warning">Not in match data</Badge>
                    </div>
                  )}
                  <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
                  {message.sources && message.sources.length > 0 && (
                    <p className="mt-2 text-xs text-text-muted">
                      Sources: {message.sources.join(", ")}
                    </p>
                  )}
                </li>
              ))}
              {isSubmitting && (
                <li className="mr-auto flex items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs text-text-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                  Querying stored match data...
                </li>
              )}
            </ul>
          )}
        </div>

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="flex flex-col gap-2 sm:flex-row sm:items-start"
        >
          <div className="flex-1">
            <label htmlFor="ask-match-input" className="sr-only">
              Ask a question about the match
            </label>
            <input
              id="ask-match-input"
              type="text"
              maxLength={400}
              disabled={isSubmitting}
              placeholder="e.g., How many runs were scored in the last over?"
              aria-invalid={Boolean(errors.question) || undefined}
              className="h-10 w-full rounded-lg border border-border bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:border-accent disabled:opacity-60"
              {...register("question")}
            />
            {errors.question && (
              <p role="alert" className="mt-1 text-xs text-red-400">
                {errors.question.message}
              </p>
            )}
          </div>
          <Button type="submit" isLoading={isSubmitting}>
            <Send className="h-4 w-4" aria-hidden="true" />
            Ask
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
