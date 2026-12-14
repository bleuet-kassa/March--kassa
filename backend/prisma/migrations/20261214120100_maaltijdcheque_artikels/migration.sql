-- Welke artikels met maaltijdcheques betaald mogen worden (enkel voeding). Per afdeling aan of uit,
-- en voor een uitzondering per artikel (leeg = vanzelf, volgens afdeling, btw en alcohol).
-- De afdelingen zonder voeding starten op "uit". Idempotent.
ALTER TABLE "Afdeling" ADD COLUMN IF NOT EXISTS "maaltijdcheque" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "maaltijdcheque" BOOLEAN;
UPDATE "Afdeling" SET "maaltijdcheque" = false WHERE "naam" ~* '^(onderhoud|private hygi|lifestyle)';
