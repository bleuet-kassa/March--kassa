-- Correcties van de betaalwijze op een afgesloten dag die nog niet in Scrada staat (wie, wanneer,
-- welk ticket, van welke naar welke betaalwijze). Enkel een nieuwe kolom; twee keer uitvoeren mag.
ALTER TABLE "Dagafsluiting" ADD COLUMN IF NOT EXISTS "correcties" JSONB;
