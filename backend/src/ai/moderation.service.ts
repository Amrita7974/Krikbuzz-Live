/**
 * AI chat moderation service boundary.
 * Content moderation rules and Gemini integration will be implemented in a later phase.
 */
export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

export interface ModerationService {
  reviewMessage(content: string): Promise<ModerationResult>;
}
