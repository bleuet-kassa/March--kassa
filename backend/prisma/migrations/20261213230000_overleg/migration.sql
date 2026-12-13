-- Overleg: intern berichtenvenster met opvolging van vragen en aanpassingen. Enkel nieuwe
-- tabellen; bestaande gegevens blijven ongemoeid. Idempotent.
CREATE TABLE IF NOT EXISTS "OverlegBericht" (
  "id" TEXT NOT NULL,
  "nr" SERIAL NOT NULL,
  "sleutel" TEXT,
  "soort" TEXT NOT NULL DEFAULT 'BERICHT',
  "tekst" TEXT NOT NULL,
  "onderwerpId" TEXT,
  "status" TEXT,
  "statusDoor" TEXT,
  "statusOp" TIMESTAMP(3),
  "voorId" TEXT,
  "doorId" TEXT NOT NULL,
  "door" TEXT NOT NULL,
  "bewerktOp" TIMESTAMP(3),
  "ingetrokkenOp" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OverlegBericht_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "OverlegBericht_nr_key" ON "OverlegBericht"("nr");
CREATE UNIQUE INDEX IF NOT EXISTS "OverlegBericht_sleutel_key" ON "OverlegBericht"("sleutel");
CREATE INDEX IF NOT EXISTS "OverlegBericht_onderwerpId_idx" ON "OverlegBericht"("onderwerpId");
CREATE INDEX IF NOT EXISTS "OverlegBericht_status_idx" ON "OverlegBericht"("status");
CREATE INDEX IF NOT EXISTS "OverlegBericht_updatedAt_idx" ON "OverlegBericht"("updatedAt");
DO $$ BEGIN
  ALTER TABLE "OverlegBericht" ADD CONSTRAINT "OverlegBericht_onderwerpId_fkey"
    FOREIGN KEY ("onderwerpId") REFERENCES "OverlegBericht"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "OverlegGelezen" (
  "gebruikerId" TEXT NOT NULL,
  "totNr" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OverlegGelezen_pkey" PRIMARY KEY ("gebruikerId")
);
