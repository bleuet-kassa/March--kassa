-- Vraag aan de klant om het saldo over te schrijven. Enkel twee nieuwe kolommen; bestaande
-- bestellingen krijgen geen betaalverzoek tot iemand het aanvinkt.
ALTER TABLE "Feestbestelling" ADD COLUMN IF NOT EXISTS "betaalVraag" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Feestbestelling" ADD COLUMN IF NOT EXISTS "betaalGevraagdOp" TIMESTAMP(3);
