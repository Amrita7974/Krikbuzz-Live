"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Send, Sparkles } from "lucide-react";
import toast from "react-hot-toast";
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
          createdAt: response.generatedAt,
        },
      ]);
    } catch (error) {
      const apiError = error as ApiError;
      toast.error(apiError.message || "Ask the Match service is unavailable.");
    }
  };

  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
          Ask the Match
        </CardTitle>
        <Badge variant="accent">AI Assistant</Badge>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-4">
        <div className="max-h-96 min-h-56 overflow-y-auto rounded-lg border border-border bg-canvas/70 p-4">
          {messages.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="Ask anything about this match"
              description="Once the backend AI endpoint is connected, ask about run rates, turning points, matchups, or recent overs."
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
                      : "mr-auto max-w-[90%] rounded-lg border border-border bg-surface px-3.5 py-2.5 text-sm text-text-secondary"
                  }
                >
                  <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
                  {message.sources && message.sources.length > 0 && (
                    <p className="mt-2 text-xs text-text-muted">
                      Sources: {message.sources.join(", ")}
                    </p>
                  )}
                </li>
              ))}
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
              placeholder="e.g., How did the powerplay run rate compare?"
              aria-invalid={Boolean(errors.question) || undefined}
              className="h-10 w-full rounded-lg border border-border bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:border-accent"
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
