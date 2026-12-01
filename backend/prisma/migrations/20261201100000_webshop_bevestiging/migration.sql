-- Webshop: de bevestigingsmail per bestelling bijhouden (wanneer verstuurd, laatste fout,
-- pogingen en de laatste poging), zodat Bestellingen toont of de klant ze kreeg en ze
-- opnieuw kan sturen; en de melding "nieuwe bestelling" aan de winkel.
ALTER TABLE "Verkoop" ADD COLUMN IF NOT EXISTS "bevestigdOp" TIMESTAMP(3);
ALTER TABLE "Verkoop" ADD COLUMN IF NOT EXISTS "bevestigingFout" TEXT;
ALTER TABLE "Verkoop" ADD COLUMN IF NOT EXISTS "bevestigingPogingen" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Verkoop" ADD COLUMN IF NOT EXISTS "bevestigingLaatstePoging" TIMESTAMP(3);
ALTER TABLE "Verkoop" ADD COLUMN IF NOT EXISTS "winkelGemeldOp" TIMESTAMP(3);
ALTER TABLE "Verkoop" ADD COLUMN IF NOT EXISTS "juridischeVersie" TEXT;
ALTER TABLE "WebshopBetaling" ADD COLUMN IF NOT EXISTS "juridischeVersie" TEXT;

-- De voorwaarden en het herroepingsrecht zoals ze golden bij een bestelling (één rij per versie).
CREATE TABLE IF NOT EXISTS "JuridischeVersie" (
    "hash" TEXT NOT NULL,
    "voorwaarden" TEXT NOT NULL,
    "herroeping" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JuridischeVersie_pkey" PRIMARY KEY ("hash")
);

-- Bestellingen van vóór deze versie: niet meer automatisch mailen (de oude code mailde zonder
-- iets te bewaren, dus mogelijk kregen ze al een bevestiging). Het personeel kan ze in
-- Bestellingen nog zelf sturen. Melding aan de winkel: niet meer achteraf.
UPDATE "Verkoop" SET "bevestigingPogingen" = 8, "winkelGemeldOp" = COALESCE("winkelGemeldOp", "datum")
WHERE "kanaal" = 'WEBSHOP' AND "bevestigdOp" IS NULL AND "bevestigingPogingen" = 0 AND "bevestigingLaatstePoging" IS NULL;
