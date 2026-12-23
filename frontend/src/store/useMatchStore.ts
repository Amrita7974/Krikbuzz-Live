import { create } from "zustand";
import type {
  ChatMessage,
  CommentaryEntry,
  ConnectionStatus,
  LeaderboardEntry,
  MatchDetail,
  MatchSummary,
} from "@/types";

interface MatchState {
  matches: MatchSummary[];
  activeMatch: MatchDetail | null;
  commentary: CommentaryEntry[];
  leaderboard: LeaderboardEntry[];
  chatMessages: ChatMessage[];
  connectionStatus: ConnectionStatus;
  setMatches: (matches: MatchSummary[]) => void;
  setActiveMatch: (match: MatchDetail | null) => void;
  setCommentary: (entries: CommentaryEntry[]) => void;
  prependCommentary: (entry: CommentaryEntry) => void;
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
  leaderboard: [],
  chatMessages: [],
  connectionStatus: "idle",

  setMatches: (matches) => set({ matches }),

  setActiveMatch: (activeMatch) => set({ activeMatch }),

  setCommentary: (commentary) => set({ commentary }),

  prependCommentary: (entry) =>
    set((state) => {
      if (state.commentary.some((item) => item.id === entry.id)) {
        return state;
      }
      return { commentary: [entry, ...state.commentary] };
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
      leaderboard: [],
      chatMessages: [],
    }),
}));
