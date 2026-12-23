/**
 * AI commentary generation service boundary.
 * Gemini integration will be implemented in a later phase.
 */
export interface CommentaryGenerationInput {
  matchId: string;
  over: number;
  ball: number;
}

export interface CommentaryService {
  generateBallCommentary(input: CommentaryGenerationInput): Promise<string>;
}
