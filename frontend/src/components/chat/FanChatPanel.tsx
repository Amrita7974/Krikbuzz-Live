"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { MessageCircle, Send, ShieldAlert } from "lucide-react";
import toast from "react-hot-toast";
import { ROUTES } from "@/constants";
import { chatService } from "@/services";
import { useAuthStore, useMatchStore } from "@/store";
import type { ApiError, ChatMessage } from "@/types";
import { chatMessageSchema, formatClockTime, type ChatMessageFormValues } from "@/utils";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
} from "@/components/common";

interface FanChatPanelProps {
  matchId: string;
  messages: ChatMessage[];
}

export function FanChatPanel({ matchId, messages }: FanChatPanelProps) {
  const user = useAuthStore((state) => state.user);
  const appendChatMessage = useMatchStore((state) => state.appendChatMessage);
  const [composerError, setComposerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ChatMessageFormValues>({
    resolver: zodResolver(chatMessageSchema),
    defaultValues: { text: "" },
  });

  const onSubmit = async (values: ChatMessageFormValues) => {
    setComposerError(null);
    try {
      const sent = await chatService.postMessage(matchId, values.text);
      appendChatMessage(sent);
      reset();
    } catch (error) {
      const apiError = error as ApiError;
      const message =
        apiError.status === 429
          ? apiError.message || "Slow down — max 5 messages per 10 seconds."
          : apiError.status === 422
            ? apiError.message || "Message rejected by moderation."
            : apiError.message || "Unable to send message.";
      setComposerError(message);
      toast.error(message);
    }
  };

  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4 text-accent" aria-hidden="true" />
          Live Fan Chat
        </CardTitle>
        <Badge variant="neutral">{messages.length} messages</Badge>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-4">
        <div className="max-h-96 min-h-56 overflow-y-auto rounded-lg border border-border bg-canvas/70 p-4">
          {messages.length === 0 ? (
            <EmptyState
              icon={MessageCircle}
              title="No fan messages yet"
              description="Messages exchanged during the match will stream into this room in real time."
              className="border-0 bg-transparent py-8"
            />
          ) : (
            <ul className="space-y-3" aria-live="polite">
              {messages.map((msg) => (
                <li
                  key={msg.id}
                  className="rounded-lg border border-border bg-surface px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-text-primary">
                        {msg.userName}
                      </span>
                      {msg.userRole === "admin" && (
                        <Badge variant="accent">admin</Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-text-muted">
                      {formatClockTime(msg.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-text-secondary break-words">
                    {msg.text}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {!user ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-elevated/60 px-4 py-3 text-sm">
            <span className="text-text-secondary">
              Sign in with a fan account to join the live match conversation.
            </span>
            <Link
              href={ROUTES.LOGIN}
              className="inline-flex h-8 items-center rounded-lg bg-accent px-3.5 text-xs font-semibold text-canvas hover:bg-accent-hover transition-colors"
            >
              Log in
            </Link>
          </div>
        ) : user.role !== "fan" ? (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-elevated/60 px-4 py-3 text-sm text-text-secondary">
            <ShieldAlert className="h-4 w-4 text-accent shrink-0" aria-hidden="true" />
            <span>Fan chat posting is restricted to fan accounts.</span>
          </div>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-2">
            {composerError && (
              <div
                role="alert"
                className="rounded-lg border border-live/35 bg-live/10 px-3 py-2 text-xs text-red-300"
              >
                {composerError}
              </div>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <div className="flex-1">
                <label htmlFor="fan-chat-input" className="sr-only">
                  Chat message
                </label>
                <input
                  id="fan-chat-input"
                  type="text"
                  maxLength={500}
                  disabled={isSubmitting}
                  placeholder="Share your take on the match... (max 5 msgs / 10s)"
                  aria-invalid={Boolean(errors.text) || undefined}
                  className="h-10 w-full rounded-lg border border-border bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:border-accent disabled:opacity-50"
                  {...register("text")}
                />
                {errors.text && (
                  <p role="alert" className="mt-1 text-xs text-red-400">
                    {errors.text.message}
                  </p>
                )}
              </div>
              <Button type="submit" isLoading={isSubmitting}>
                <Send className="h-4 w-4" aria-hidden="true" />
                Send
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
