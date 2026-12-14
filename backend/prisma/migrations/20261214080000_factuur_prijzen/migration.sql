-- Facturen inlezen: het artikelnummer van de leverancier onthouden bij de koppeling, zodat de
-- volgende factuur de lijn ook herkent als de omschrijving een beetje anders is.
ALTER TABLE "FactuurKoppeling" ADD COLUMN IF NOT EXISTS "artikelnummer" TEXT;
CREATE INDEX IF NOT EXISTS "FactuurKoppeling_leverancierId_artikelnummer_idx" ON "FactuurKoppeling"("leverancierId", "artikelnummer");
