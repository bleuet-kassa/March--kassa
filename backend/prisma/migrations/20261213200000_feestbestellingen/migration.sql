-- Feestbestellingen: bestellingen van feestmenu's met ordernummer, tijdslot, voorschot/saldo en
-- bevestiging. Enkel nieuwe tabellen; bestaande gegevens blijven ongemoeid. Idempotent.
CREATE TABLE IF NOT EXISTS "Feestbestelling" (
  "id" TEXT NOT NULL,
  "volgnummer" INTEGER NOT NULL,
  "nummer" TEXT NOT NULL,
  "sleutel" TEXT,
  "naam" TEXT NOT NULL,
  "telefoon" TEXT,
  "email" TEXT,
  "personen" INTEGER,
  "allergieen" TEXT,
  "opmerking" TEXT,
  "origineel" TEXT,
  "herkomst" TEXT NOT NULL DEFAULT 'PAPIER',
  "afhaalDag" TEXT,
  "afhaalTijd" TEXT,
  "status" TEXT NOT NULL DEFAULT 'NIEUW',
  "bevestigdOp" TIMESTAMP(3),
  "bevestigdVia" TEXT,
  "bevestigdInhoud" TEXT,
  "mailFout" TEXT,
  "afgehaaldOp" TIMESTAMP(3),
  "versie" INTEGER NOT NULL DEFAULT 0,
  "aangemaaktDoor" TEXT,
  "gewijzigdDoor" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Feestbestelling_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Feestbestelling_volgnummer_key" ON "Feestbestelling"("volgnummer");
CREATE UNIQUE INDEX IF NOT EXISTS "Feestbestelling_nummer_key" ON "Feestbestelling"("nummer");
CREATE UNIQUE INDEX IF NOT EXISTS "Feestbestelling_sleutel_key" ON "Feestbestelling"("sleutel");
CREATE INDEX IF NOT EXISTS "Feestbestelling_afhaalDag_afhaalTijd_idx" ON "Feestbestelling"("afhaalDag", "afhaalTijd");

CREATE TABLE IF NOT EXISTS "Feestlijn" (
  "id" TEXT NOT NULL,
  "bestellingId" TEXT NOT NULL,
  "productId" TEXT,
  "naam" TEXT NOT NULL,
  "aantal" DECIMAL(12,3) NOT NULL,
  "eenheid" TEXT NOT NULL DEFAULT 'STUK',
  "prijs" DECIMAL(10,2) NOT NULL,
  "isExtra" BOOLEAN NOT NULL DEFAULT false,
  "geschat" BOOLEAN NOT NULL DEFAULT false,
  "volgorde" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "Feestlijn_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Feestlijn_bestellingId_idx" ON "Feestlijn"("bestellingId");

CREATE TABLE IF NOT EXISTS "Feestbetaling" (
  "id" TEXT NOT NULL,
  "bestellingId" TEXT NOT NULL,
  "sleutel" TEXT,
  "bedrag" DECIMAL(10,2) NOT NULL,
  "datum" TEXT NOT NULL,
  "wijze" TEXT,
  "inKassa" BOOLEAN NOT NULL DEFAULT true,
  "verkoopId" TEXT,
  "notitie" TEXT,
  "door" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Feestbetaling_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Feestbetaling_sleutel_key" ON "Feestbetaling"("sleutel");
CREATE INDEX IF NOT EXISTS "Feestbetaling_bestellingId_idx" ON "Feestbetaling"("bestellingId");
CREATE INDEX IF NOT EXISTS "Feestbetaling_verkoopId_idx" ON "Feestbetaling"("verkoopId");

CREATE TABLE IF NOT EXISTS "Feestlog" (
  "id" TEXT NOT NULL,
  "bestellingId" TEXT NOT NULL,
  "moment" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "door" TEXT,
  "tekst" TEXT NOT NULL,
  CONSTRAINT "Feestlog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Feestlog_bestellingId_idx" ON "Feestlog"("bestellingId");

CREATE TABLE IF NOT EXISTS "Feestdag" (
  "datum" TEXT NOT NULL,
  "open" BOOLEAN,
  "van" TEXT,
  "tot" TEXT,
  "slotMinuten" INTEGER,
  "maxPerSlot" INTEGER,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Feestdag_pkey" PRIMARY KEY ("datum")
);

CREATE TABLE IF NOT EXISTS "FeestTicketGewoon" (
  "verkoopId" TEXT NOT NULL,
  "door" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FeestTicketGewoon_pkey" PRIMARY KEY ("verkoopId")
);

DO $$ BEGIN
  ALTER TABLE "Feestlijn" ADD CONSTRAINT "Feestlijn_bestellingId_fkey" FOREIGN KEY ("bestellingId") REFERENCES "Feestbestelling"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Feestbetaling" ADD CONSTRAINT "Feestbetaling_bestellingId_fkey" FOREIGN KEY ("bestellingId") REFERENCES "Feestbestelling"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Feestlog" ADD CONSTRAINT "Feestlog_bestellingId_fkey" FOREIGN KEY ("bestellingId") REFERENCES "Feestbestelling"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
