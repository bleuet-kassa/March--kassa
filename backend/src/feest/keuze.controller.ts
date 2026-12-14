import { Body, Controller, Get, Header, Param, Post } from '@nestjs/common';
import { Publiek } from '../auth/auth.guard';
import { KeuzeService } from './keuze.service';

// Openbaar, met de geheime code uit de link. Enkel kijken (GET) verandert nooit iets: mailprogramma's
// en WhatsApp openen links soms zelf om ze na te kijken.
@Publiek()
@Controller('afhalen')
export class KeuzeController {
  constructor(private readonly keuze: KeuzeService) {}

  @Get(':code')
  @Header('Cache-Control', 'no-store')
  toon(@Param('code') code: string) { return this.keuze.toon(code); }

  @Post(':code')
  kies(@Param('code') code: string, @Body() body: any) { return this.keuze.kies(code, body); }
}
