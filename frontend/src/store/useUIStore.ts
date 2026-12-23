import { create } from "zustand";
import type { MatchTabId } from "@/constants";

interface UIState {
  activeMatchTab: MatchTabId;
  isMobileNavOpen: boolean;
  setActiveMatchTab: (tab: MatchTabId) => void;
  setMobileNavOpen: (open: boolean) => void;
  toggleMobileNav: () => void;
}

export const useUIStore = create<UIState>((set) => ({
  activeMatchTab: "scoreboard",
  isMobileNavOpen: false,
  setActiveMatchTab: (activeMatchTab) => set({ activeMatchTab }),
  setMobileNavOpen: (isMobileNavOpen) => set({ isMobileNavOpen }),
  toggleMobileNav: () =>
    set((state) => ({ isMobileNavOpen: !state.isMobileNavOpen })),
}));
