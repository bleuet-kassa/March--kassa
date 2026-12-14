-- Feestbestellingen: de klant kiest zelf een vrij afhaalmoment via een persoonlijke link.
-- Enkel nieuwe, lege kolommen; bestaande bestellingen blijven ongemoeid.
ALTER TABLE "Feestbestelling" ADD COLUMN IF NOT EXISTS "keuzeCode" TEXT;
ALTER TABLE "Feestbestelling" ADD COLUMN IF NOT EXISTS "keuzeGevraagdOp" TIMESTAMP(3);
ALTER TABLE "Feestbestelling" ADD COLUMN IF NOT EXISTS "keuzeGevraagdVia" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Feestbestelling_keuzeCode_key" ON "Feestbestelling"("keuzeCode");
