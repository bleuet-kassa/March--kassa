import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Recht, Rollen } from '../auth/auth.guard';
import { FeestService, type Wie } from './feest.service';

const wie = (req: any): Wie => ({ id: req.user?.sub ?? null, naam: req.user?.naam ?? null, rol: req.user?.rol ?? null });

// Feestbestellingen: voor iedereen met de toegang "bestellingen" (standaard aan).
@Recht('bestellingen')
@Controller('feest')
export class FeestController {
  constructor(private readonly feest: FeestService) {}

  @Get()
  lijst() { return this.feest.lijst(); }
  @Post()
  maak(@Req() req: any, @Body() body: any) { return this.feest.maak(body, wie(req)); }

  // Vaste paden vóór de :id-routes.
  @Get('instellingen')
  instellingen() { return this.feest.instellingen(); }
  @Rollen('BEHEER', 'BEHEERDER')
  @Put('instellingen')
  zetInstellingen(@Body() body: any) { return this.feest.zetInstellingen(body); }
  @Get('mailstatus')
  mailStatus() { return this.feest.mailStatus(); }
  // Klantenblad: tips om thuis op te warmen en te dresseren, en een dankjewel. Iedereen drukt af,
  // enkel een beheerder past de teksten aan.
  @Get('klantenblad')
  klantenblad() { return this.feest.klantenblad(); }
  @Rollen('BEHEER', 'BEHEERDER')
  @Put('klantenblad')
  zetKlantenblad(@Req() req: any, @Body() body: any) { return this.feest.zetKlantenblad(body, wie(req)); }
  @Get('artikels')
  artikels(@Query('zoek') zoek?: string) { return this.feest.artikels(zoek); }

  @Get('dagen')
  dagen(@Query('van') van?: string, @Query('aantal') aantal?: string) { return this.feest.dagenMetStand(van, aantal); }
  @Rollen('BEHEER', 'BEHEERDER')
  @Put('dagen/:datum')
  zetDag(@Param('datum') datum: string, @Body() body: any) { return this.feest.zetDag(datum, body); }
  @Get('dagen/:datum/verdeel')
  verdeel(@Param('datum') datum: string) { return this.feest.verdeelVoorstel(datum); }
  @Post('dagen/:datum/verdeel')
  verdeelToepassen(@Req() req: any, @Param('datum') datum: string, @Body() body: any) { return this.feest.verdeelToepassen(datum, body?.toewijzen, wie(req)); }

  @Get('keuken')
  keuken(@Query('van') van?: string, @Query('tot') tot?: string) { return this.feest.keuken(van, tot); }
  // Wat er in de verpakking van elk feestartikel zit, voor de afdruk van alle bestellingen.
  @Get('inhoud')
  inhoud() { return this.feest.inhoud(); }

  @Get('tickets')
  tickets(@Query('bedrag') bedrag?: string) { return this.feest.tickets(bedrag); }
  @Get('tickets/open')
  openTickets() { return this.feest.openTickets(); }
  @Post('tickets/:id/gewoon')
  gewoon(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.ticketGewoon(id, body?.gewoon !== false, wie(req)); }

  @Get('export.xlsx')
  async excel(@Res() res: Response) {
    const buf = await this.feest.excel();
    // Altijd vers: een nieuwe of gewijzigde bestelling staat er bij de volgende download meteen in.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="feestbestellingen.xlsx"');
    res.send(buf);
  }

  @Get(':id')
  een(@Param('id') id: string) { return this.feest.een(id); }
  @Put(':id')
  wijzig(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.wijzig(id, body, wie(req)); }
  @Post(':id/status')
  status(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.zetStatus(id, body, wie(req)); }
  @Post(':id/extra')
  extra(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.extra(id, body, wie(req)); }

  // Voorschot, saldo of terugbetaling echt in de kassa inslaan: maakt een kassaverkoop.
  @Post(':id/innen')
  innen(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.innen(id, body, wie(req)); }
  @Post(':id/betalingen')
  betaal(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.betaal(id, body, wie(req)); }
  @Patch(':id/betalingen/:bid')
  wijzigBetaling(@Req() req: any, @Param('id') id: string, @Param('bid') bid: string, @Body() body: any) { return this.feest.wijzigBetaling(id, bid, body, wie(req)); }
  @Delete(':id/betalingen/:bid')
  wisBetaling(@Req() req: any, @Param('id') id: string, @Param('bid') bid: string) { return this.feest.wisBetaling(id, bid, wie(req)); }

  // Komt er een betaalverzoek (overschrijving met QR-code) in het bericht naar deze klant?
  @Post(':id/betaalvraag')
  betaalvraag(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.zetBetaalvraag(id, body?.aan === true, wie(req)); }
  @Get(':id/bevestiging')
  bevestiging(@Param('id') id: string) { return this.feest.bevestiging(id); }
  @Post(':id/mail')
  mail(@Req() req: any, @Param('id') id: string) { return this.feest.stuurMail(id, wie(req)); }
  @Post(':id/testmail')
  testMail(@Param('id') id: string, @Body() body: any) { return this.feest.testMail(id, body?.naar); }
  @Post(':id/bevestigd')
  bevestigd(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.feest.bevestigdVia(id, body?.via, body?.vraag === true, wie(req)); }
}
