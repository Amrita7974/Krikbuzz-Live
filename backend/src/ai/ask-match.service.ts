/**
 * AI "Ask the Match" Q&A service boundary.
 * Gemini RAG/context integration will be implemented in a later phase.
 */
export interface AskMatchInput {
  matchId: string;
  question: string;
}

export interface AskMatchResult {
  answer: string;
  sources: string[];
}

export interface AskMatchService {
  ask(input: AskMatchInput): Promise<AskMatchResult>;
}
