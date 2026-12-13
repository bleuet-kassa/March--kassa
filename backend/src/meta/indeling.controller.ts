import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Rollen } from '../auth/auth.guard';
import { IndelingService } from './indeling.service';

// Afdelingen en categorieën beheren: enkel beheerders.
@Rollen('BEHEER', 'BEHEERDER')
@Controller('meta/indeling')
export class IndelingController {
  constructor(private readonly indeling: IndelingService) {}

  @Get()
  lijst() { return this.indeling.lijst(); }
  @Post('afdeling')
  nieuweAfdeling(@Body() body: any) { return this.indeling.nieuweAfdeling(body); }
  @Post('categorie')
  nieuweCategorie(@Body() body: any) { return this.indeling.nieuweCategorie(body); }
  @Patch('afdeling/:id')
  wijzigAfdeling(@Param('id') id: string, @Body() body: any) { return this.indeling.wijzigAfdeling(id, body); }
  @Patch('categorie/:id')
  wijzigCategorie(@Param('id') id: string, @Body() body: any) { return this.indeling.wijzigCategorie(id, body); }
  // Verwijderen met { naarId }: waar de artikels naartoe gaan.
  @Post('afdeling/:id/verwijder')
  verwijderAfdeling(@Param('id') id: string, @Body() body: any) { return this.indeling.verwijderAfdeling(id, body); }
  @Post('categorie/:id/verwijder')
  verwijderCategorie(@Param('id') id: string, @Body() body: any) { return this.indeling.verwijderCategorie(id, body); }
}
