/**
 * Ball-by-ball match simulator boundary.
 * Simulation loop and event broadcasting will be implemented in a later phase.
 */
export interface BallSimulatorOptions {
  matchId: string;
  intervalMs: number;
}

export class BallSimulator {
  private readonly options: BallSimulatorOptions;

  constructor(options: BallSimulatorOptions) {
    this.options = options;
  }

  getMatchId(): string {
    return this.options.matchId;
  }

  getIntervalMs(): number {
    return this.options.intervalMs;
  }
}
