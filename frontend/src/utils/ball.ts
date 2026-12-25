import type { BallOutcome, BallRecord, CommentaryEntry, WsBallEvent } from "@/types";

type BallLike = BallRecord | WsBallEvent;

function resolveOutcome(ball: BallLike): BallOutcome {
  if (ball.wickets > 0) return "wicket";
  switch (ball.deliveryType) {
    case "WIDE":
      return "wide";
    case "NO_BALL":
      return "noball";
    case "BYE":
      return "bye";
    case "LEG_BYE":
      return "legbye";
    default:
      if (ball.runs === 0) return "dot";
      if (ball.runs === 4) return "four";
      if (ball.runs === 6) return "six";
      return "run";
  }
}

function buildDeliverySummaryText(ball: BallLike): string {
  const totalRuns = ball.runs + ball.extraRuns;
  if (ball.wickets > 0) {
    const victim = ball.wicketPlayer ?? ball.batter;
    const how = ball.dismissalType ?? "out";
    return `WICKET! ${victim} (${how}).`;
  }
  switch (ball.deliveryType) {
    case "WIDE":
      return `Wide ball — ${ball.extraRuns} extra run${ball.extraRuns === 1 ? "" : "s"}.`;
    case "NO_BALL":
      return ball.runs > 0
        ? `No-ball! ${ball.runs} run${ball.runs === 1 ? "" : "s"} off the bat (+${ball.extraRuns} extra).`
        : `No-ball — ${ball.extraRuns} extra run${ball.extraRuns === 1 ? "" : "s"}.`;
    case "BYE":
      return `${ball.extraRuns} bye${ball.extraRuns === 1 ? "" : "s"}.`;
    case "LEG_BYE":
      return `${ball.extraRuns} leg-bye${ball.extraRuns === 1 ? "" : "s"}.`;
    case "PENALTY":
      return `Penalty runs awarded: ${ball.extraRuns}.`;
    default:
      if (ball.runs === 0) return "No run (dot ball).";
      if (ball.runs === 4) return "FOUR runs off the bat.";
      if (ball.runs === 6) return "SIX runs off the bat.";
      return `${totalRuns} run${totalRuns === 1 ? "" : "s"} scored.`;
  }
}

export function ballToCommentaryEntry(ball: BallLike): CommentaryEntry {
  const overIndex = Math.max(0, ball.overNumber - 1);
  return {
    id: `ball-${ball.matchId}-${ball.seq}`,
    matchId: ball.matchId,
    inningsNumber: ball.inningsNumber,
    over: ball.overNumber,
    ball: ball.ballNumber,
    ballLabel: `${overIndex}.${ball.ballNumber}`,
    runsScored: ball.runs + ball.extraRuns,
    outcome: resolveOutcome(ball),
    isWicket: ball.wickets > 0,
    batterName: ball.batter,
    bowlerName: ball.bowler,
    text: buildDeliverySummaryText(ball),
    timestamp: ball.timestamp,
  };
}
