-- Additive migration: persistent AI innings summaries (G2).
-- Does not modify or drop any existing table, column, index, or row.

-- CreateTable
CREATE TABLE "innings_summaries" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsId" TEXT NOT NULL,
    "overview" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "keyEvents" JSONB NOT NULL,
    "wicketsSummary" JSONB NOT NULL,
    "topBatting" JSONB,
    "model" VARCHAR(80) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "innings_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "innings_summaries_inningsId_key" ON "innings_summaries"("inningsId");

-- CreateIndex
CREATE INDEX "innings_summaries_matchId_createdAt_idx" ON "innings_summaries"("matchId", "createdAt");

-- AddForeignKey
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
