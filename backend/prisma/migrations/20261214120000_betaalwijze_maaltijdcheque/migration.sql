-- Nieuwe betaalwijze aan de kassa: maaltijdcheques. Enkel een extra waarde, bestaande verkopen
-- blijven ongemoeid. Apart van de volgende migratie: een nieuwe waarde mag pas daarna gebruikt worden.
ALTER TYPE "Betaalwijze" ADD VALUE IF NOT EXISTS 'MAALTIJDCHEQUE';
