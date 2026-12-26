import { create } from "zustand";
import type {
  AiCommentaryItem,
  ChatMessage,
  CommentaryEntry,
  ConnectionStatus,
  InningsSummary,
  LeaderboardEntry,
  MatchDetail,
  MatchSummary,
} from "@/types";

export const MAX_COMMENTARY_ENTRIES = 300;

function extractBallSeq(entry: CommentaryEntry): number | null {
  const match = /^ball-.+-(\d+)$/.exec(entry.id);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function mergeAndSortCommentary(
  existing: CommentaryEntry[],
  incoming: CommentaryEntry[],
  maxEntries: number = MAX_COMMENTARY_ENTRIES
): CommentaryEntry[] {
  if (incoming.length === 0) return existing;

  const byId = new Map<string, CommentaryEntry>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    const prev = byId.get(item.id);
    if (prev) {
      // Preserve persisted AI commentary text when merging ball events onto an existing entry.
      byId.set(item.id, {
        ...item,
        aiText: item.aiText ?? prev.aiText,
        deliveryId: item.deliveryId ?? prev.deliveryId,
        source: item.aiText || prev.aiText ? "ai" : item.source ?? prev.source,
      });
    } else {
      byId.set(item.id, item);
    }
  }

  // Precompute numeric seq once per entry so sorting avoids repeated regex parsing.
  const keyed = Array.from(byId.values(), (entry) => ({
    entry,
    seq: extractBallSeq(entry),
  }));

  keyed.sort((a, b) => {
    if (a.seq !== null && b.seq !== null) {
      return b.seq - a.seq;
    }
    if (b.entry.inningsNumber !== a.entry.inningsNumber) {
      return b.entry.inningsNumber - a.entry.inningsNumber;
    }
    if (b.entry.over !== a.entry.over) {
      return b.entry.over - a.entry.over;
    }
    return b.entry.ball - a.entry.ball;
  });

  return keyed.slice(0, maxEntries).map((item) => item.entry);
}

function aiCommentaryItemToEntry(item: AiCommentaryItem): CommentaryEntry {
  const overIndex = Math.max(0, item.overNumber - 1);
  const outcome =
    item.wickets > 0
      ? "wicket"
      : item.deliveryType === "WIDE"
        ? "wide"
        : item.deliveryType === "NO_BALL"
          ? "noball"
          : item.deliveryType === "BYE"
            ? "bye"
            : item.deliveryType === "LEG_BYE"
              ? "legbye"
              : item.runs === 0
                ? "dot"
                : item.runs === 4
                  ? "four"
                  : item.runs === 6
                    ? "six"
                    : "run";
  return {
    id: `ball-${item.matchId}-${item.seq}`,
    matchId: item.matchId,
    deliveryId: item.deliveryId,
    inningsNumber: item.inningsNumber,
    over: item.overNumber,
    ball: item.ballNumber,
    ballLabel: `${overIndex}.${item.ballNumber}`,
    runsScored: item.runs + item.extraRuns,
    outcome,
    isWicket: item.wickets > 0,
    batterName: item.batter,
    bowlerName: item.bowler,
    text: item.text,
    aiText: item.text,
    source: "ai",
    timestamp: item.timestamp,
  };
}

interface MatchState {
  matches: MatchSummary[];
  activeMatch: MatchDetail | null;
  commentary: CommentaryEntry[];
  commentaryAiAvailable: boolean | null;
  commentaryAiMessage: string | null;
  inningsSummaries: InningsSummary[];
  summariesAiAvailable: boolean | null;
  summariesMessage: string | null;
  leaderboard: LeaderboardEntry[];
  chatMessages: ChatMessage[];
  connectionStatus: ConnectionStatus;
  setMatches: (matches: MatchSummary[]) => void;
  setActiveMatch: (match: MatchDetail | null) => void;
  setCommentary: (entries: CommentaryEntry[]) => void;
  mergeCommentary: (entries: CommentaryEntry[]) => void;
  applyBallBatch: (entries: CommentaryEntry[], latestScore?: MatchDetail | null) => void;
  prependCommentary: (entry: CommentaryEntry) => void;
  applyAiCommentary: (item: AiCommentaryItem) => void;
  applyAiCommentaryBatch: (items: AiCommentaryItem[]) => void;
  setCommentaryAiStatus: (available: boolean | null, message: string | null) => void;
  setInningsSummaries: (
    summaries: InningsSummary[],
    aiAvailable: boolean | null,
    message: string | null
  ) => void;
  upsertInningsSummary: (summary: InningsSummary) => void;
  setLeaderboard: (entries: LeaderboardEntry[]) => void;
  setChatMessages: (messages: ChatMessage[]) => void;
  appendChatMessage: (message: ChatMessage) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  resetActiveMatch: () => void;
}

export const useMatchStore = create<MatchState>((set) => ({
  matches: [],
  activeMatch: null,
  commentary: [],
  commentaryAiAvailable: null,
  commentaryAiMessage: null,
  inningsSummaries: [],
  summariesAiAvailable: null,
  summariesMessage: null,
  leaderboard: [],
  chatMessages: [],
  connectionStatus: "idle",

  setMatches: (matches) => set({ matches }),

  setActiveMatch: (activeMatch) => set({ activeMatch }),

  setCommentary: (commentary) => set({ commentary }),

  mergeCommentary: (entries) =>
    set((state) => {
      if (entries.length === 0) return state;
      return { commentary: mergeAndSortCommentary(state.commentary, entries) };
    }),

  applyBallBatch: (entries, latestScore) =>
    set((state) => {
      const nextCommentary =
        entries.length > 0
          ? mergeAndSortCommentary(state.commentary, entries)
          : state.commentary;

      let nextActiveMatch = state.activeMatch;
      if (latestScore) {
        const currentSeq = state.activeMatch?.latestSeq ?? -1;
        const incomingSeq = latestScore.latestSeq ?? -1;
        if (!state.activeMatch || incomingSeq >= currentSeq) {
          nextActiveMatch = latestScore;
        }
      }

      if (
        nextCommentary === state.commentary &&
        nextActiveMatch === state.activeMatch
      ) {
        return state;
      }
      return { commentary: nextCommentary, activeMatch: nextActiveMatch };
    }),

  prependCommentary: (entry) =>
    set((state) => {
      if (
        state.commentary.some(
          (item) => item.id === entry.id && (!entry.aiText || item.aiText === entry.aiText)
        )
      ) {
        return state;
      }
      return { commentary: mergeAndSortCommentary(state.commentary, [entry]) };
    }),

  applyAiCommentary: (item) =>
    set((state) => ({
      commentary: mergeAndSortCommentary(state.commentary, [
        aiCommentaryItemToEntry(item),
      ]),
    })),

  applyAiCommentaryBatch: (items) =>
    set((state) => {
      if (items.length === 0) return state;
      return {
        commentary: mergeAndSortCommentary(
          state.commentary,
          items.map(aiCommentaryItemToEntry)
        ),
      };
    }),

  setCommentaryAiStatus: (commentaryAiAvailable, commentaryAiMessage) =>
    set({ commentaryAiAvailable, commentaryAiMessage }),

  setInningsSummaries: (inningsSummaries, summariesAiAvailable, summariesMessage) =>
    set({ inningsSummaries, summariesAiAvailable, summariesMessage }),

  upsertInningsSummary: (summary) =>
    set((state) => {
      const filtered = state.inningsSummaries.filter(
        (item) => item.inningsId !== summary.inningsId
      );
      return {
        inningsSummaries: [...filtered, summary].sort(
          (a, b) => b.inningsNumber - a.inningsNumber
        ),
      };
    }),

  setLeaderboard: (leaderboard) => set({ leaderboard }),

  setChatMessages: (chatMessages) => set({ chatMessages }),

  appendChatMessage: (message) =>
    set((state) => {
      if (state.chatMessages.some((item) => item.id === message.id)) {
        return state;
      }
      return { chatMessages: [...state.chatMessages, message] };
    }),

  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),

  resetActiveMatch: () =>
    set({
      activeMatch: null,
      commentary: [],
      commentaryAiAvailable: null,
      commentaryAiMessage: null,
      inningsSummaries: [],
      summariesAiAvailable: null,
      summariesMessage: null,
      leaderboard: [],
      chatMessages: [],
    }),
}));
