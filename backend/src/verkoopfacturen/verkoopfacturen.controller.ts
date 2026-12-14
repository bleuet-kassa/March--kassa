import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import { VerkoopfacturenService, type FactuurInstellingen } from './verkoopfacturen.service';
import { Recht } from '../auth/auth.guard';

// Verkoopfacturen uit de kassa (per ticket / maandfactuur per bedrijf) -> Scrada concept.
@Controller('verkoopfacturen')
export class VerkoopfacturenController {
  constructor(private readonly facturen: VerkoopfacturenService) {}

  // GET /verkoopfacturen -> lijst met betaal- en Scrada-status
  @Recht('boekhouding')
  @Get()
  lijst() {
    return this.facturen.lijst();
  }

  // GET /verkoopfacturen/overzicht -> aantallen (openstaand, te versturen, tickets zonder factuur)
  @Recht('boekhouding')
  @Get('overzicht')
  overzicht() {
    return this.facturen.overzicht();
  }

  // GET /verkoopfacturen/kassa-facturen?alle=1 -> facturen gevraagd aan de kassa ("Factuur voor
  // deze verkoop"): eerst wat nog naar de klant moet. Maakt ontbrekende ticketfacturen alsnog aan.
  @Recht('rekeningen', 'boekhouding')
  @Get('kassa-facturen')
  kassaFacturen(@Query('alle') alle?: string) {
    return this.facturen.kassaFacturen({ ookVerstuurd: alle === '1' });
  }

  // GET /verkoopfacturen/klanten -> bewaarde factuurklanten (B2B) voor de keuze aan de kassa
  @Get('klanten')
  klanten() {
    return this.facturen.klanten();
  }

  // GET /verkoopfacturen/open-rekeningen -> openstaande rekeningen per klant (alle medewerkers)
  @Get('open-rekeningen')
  openRekeningen() {
    return this.facturen.openRekeningen();
  }

  // GET /verkoopfacturen/rekening-klanten -> alle klanten/bedrijven met rekeninghistoriek + saldo
  @Recht('open_rekeningen', 'rekeningen', 'boekhouding')
  @Get('rekening-klanten')
  rekeningKlanten() {
    return this.facturen.rekeningKlanten();
  }

  // GET /verkoopfacturen/rekening-uittreksel?sleutel=k:…|b:…&van&tot -> uittreksel met lopend saldo
  @Recht('open_rekeningen', 'rekeningen', 'boekhouding')
  @Get('rekening-uittreksel')
  rekeningUittreksel(@Query('sleutel') sleutel: string, @Query('van') van?: string, @Query('tot') tot?: string) {
    return this.facturen.rekeningUittreksel(String(sleutel ?? ''), van || undefined, tot || undefined);
  }

  // POST /verkoopfacturen/markeer-maand { sleutel, maand: "JJJJ-MM", gefactureerd, referentie? }
  // -> een maand handmatig als (niet) gefactureerd aanduiden
  @Recht('rekeningen', 'boekhouding')
  @Post('markeer-maand')
  markeerMaand(@Body() body: { sleutel: string; maand: string; gefactureerd: boolean; referentie?: string | null }) {
    return this.facturen.markeerMaand({ sleutel: String(body?.sleutel ?? ''), maand: String(body?.maand ?? ''), gefactureerd: !!body?.gefactureerd, referentie: body?.referentie ?? null });
  }

  // POST /verkoopfacturen/betaling { sleutel, betalingen:[{betaalwijze,bedrag}] }
  // -> betaling van een rekening ontvangen aan de kassa (alle medewerkers)
  @Post('betaling')
  betaling(@Req() req: any, @Body() body: { sleutel: string; betalingen: { betaalwijze: string; bedrag: number }[] }) {
    return this.facturen.registreerBetaling({ sleutel: body?.sleutel, betalingen: body?.betalingen ?? [], gebruikerId: req.user?.sub });
  }

  // PUT /verkoopfacturen/klanten/:id { email, telefoon, adres } -> klantgegevens bijwerken vanuit de kassa (alle medewerkers)
  @Put('klanten/:id')
  zetKlant(@Param('id') id: string, @Body() body: { email?: string | null; telefoon?: string | null; adres?: string | null }) {
    return this.facturen.zetKlantGegevens(id, body ?? {});
  }

  // GET /verkoopfacturen/mail-status -> is e-mail (SMTP) ingesteld?
  @Get('mail-status')
  mailStatus() {
    return this.facturen.mailStatus();
  }

  // POST /verkoopfacturen/mail-rekeningen -> alle nog niet gemailde rekeningen (particulieren) versturen
  @Post('mail-rekeningen')
  @Recht('boekhouding')
  mailRekeningen() {
    return this.facturen.mailOpenRekeningen();
  }

  // POST /verkoopfacturen/:id/mail { naar? } -> deze rekening per e-mail naar de klant
  @Post(':id/mail')
  @Recht('boekhouding')
  mailRekening(@Param('id') id: string, @Body() body: { naar?: string }) {
    return this.facturen.mailRekening(id, body?.naar);
  }

  // GET /verkoopfacturen/te-factureren -> per klant/bedrijf de open aankopen die nog in geen factuur zitten
  @Recht('boekhouding')
  @Get('te-factureren')
  teFactureren() {
    return this.facturen.teFactureren();
  }

  // POST /verkoopfacturen/factureer { sleutel, lopendeMaand? } -> bedrijf: één factuur per
  // afgelopen kalendermaand; particulier: één rekening met alle open aankopen
  @Post('factureer')
  @Recht('boekhouding')
  async factureer(@Body() body: { sleutel: string; lopendeMaand?: boolean }) {
    const r = await this.facturen.maakBundelVoorSleutel(String(body?.sleutel ?? ''), { lopendeMaand: !!body?.lopendeMaand });
    return { aantal: r.aantal, totaal: r.totaal, factuur: { id: r.factuur.id, nummer: r.factuur.nummer }, facturen: r.facturen.map((f) => ({ id: f.id, nummer: f.nummer, periode: f.periode, totaal: Number(f.totaalIncl) })) };
  }

  // POST /verkoopfacturen/factureer-alles -> maandafsluiting: elke open rekening één factuur
  @Post('factureer-alles')
  @Recht('boekhouding')
  factureerAlles() {
    return this.facturen.factureerAlles();
  }

  // GET/PUT /verkoopfacturen/instellingen -> prefix nummering, verkoopdagboek in Scrada, vervaldagen
  @Recht('boekhouding')
  @Get('instellingen')
  instellingen() {
    return this.facturen.instellingen();
  }
  @Put('instellingen')
  @Recht('boekhouding')
  zetInstellingen(@Body() body: Partial<FactuurInstellingen> & { volgendeVolgnummer?: number }) {
    return this.facturen.zetInstellingen(body ?? {});
  }

  // GET /verkoopfacturen/:id -> detail + de Scrada-payload (verstuurt niets)
  @Recht('rekeningen', 'boekhouding')
  @Get(':id')
  detail(@Param('id') id: string) {
    return this.facturen.detail(id);
  }

  // POST /verkoopfacturen/ticket/:verkoopId -> factuur maken voor één ticket
  @Post('ticket/:verkoopId')
  @Recht('boekhouding')
  ticket(@Param('verkoopId') verkoopId: string) {
    return this.facturen.maakVoorVerkoop(verkoopId);
  }

  // PUT /verkoopfacturen/:id/weergave { samenvatten, omschrijving } -> enkel totalen per BTW-tarief (vóór verzending)
  @Put(':id/weergave')
  @Recht('boekhouding')
  weergave(@Param('id') id: string, @Body() body: { samenvatten?: boolean; omschrijving?: string | null }) {
    return this.facturen.zetWeergave(id, body ?? {});
  }

  // DELETE /verkoopfacturen/:id -> factuur verwijderen (bv. testfacturen); tickets worden losgemaakt
  @Delete(':id')
  @Recht('boekhouding')
  verwijder(@Param('id') id: string) {
    return this.facturen.verwijder(id);
  }

  // POST /verkoopfacturen/:id/verstuur -> deze factuur (als concept) naar Scrada + dagboekcorrectie
  @Post(':id/verstuur')
  @Recht('boekhouding')
  verstuur(@Param('id') id: string) {
    return this.facturen.verstuurNaarScrada(id);
  }

  // POST /verkoopfacturen/verstuur -> alles wat klaarstaat (na de dagen), op vraag van de beheerder
  @Post('verstuur')
  @Recht('boekhouding')
  verstuurAlles() {
    return this.facturen.verstuurOpenstaande();
  }
}
