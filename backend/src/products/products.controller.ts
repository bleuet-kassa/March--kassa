import { Body, Controller, Delete, Get, Param, Post, Patch, Query } from '@nestjs/common';
import { ProductsService, ProductInput } from './products.service';
import { Recht } from '../auth/auth.guard';

@Controller('producten')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  // GET /producten?zoek=...  -> lijst (met zoekterm)
  @Get()
  findAll(@Query('zoek') zoek?: string) {
    return this.products.findAll(zoek);
  }

  // Specifieke routes VÓÓR de :id-route, anders vangt :id ze op.
  @Get('nieuwe-barcode')
  nieuweBarcode() {
    return this.products.nieuweBarcode().then((barcode) => ({ barcode }));
  }

  // GET /producten/speciaal -> "diversen"/vrij-bedrag-knoppen voor de kassa
  @Get('speciaal')
  speciaal() {
    return this.products.speciaal();
  }

  // GET /producten/diversen -> knoppen Diversen per btw-voet aan de kassa. De kassa toont ze enkel
  // als de gekozen verkoper een beheerder is; de kassa zelf is meestal met een gewoon account aangemeld.
  @Recht('kassa')
  @Get('diversen')
  diversen() {
    return this.products.diversen();
  }

  // GET /producten/statiegeld -> statiegeldsoorten (vaste bedragen) voor kassa en beheer
  @Get('statiegeld')
  statiegeld() {
    return this.products.statiegeldSoorten();
  }
  // POST /producten/statiegeld { naam, bedrag } -> nieuwe statiegeldsoort (alle medewerkers, ook vanuit de kassa)
  @Post('statiegeld')
  maakStatiegeld(@Body() body: { naam: string; bedrag: number }) {
    return this.products.maakStatiegeldSoort(body);
  }
  // PATCH /producten/statiegeld/:id { naam?, bedrag? } -> statiegeldsoort aanpassen
  @Patch('statiegeld/:id')
  wijzigStatiegeld(@Param('id') id: string, @Body() body: { naam?: string; bedrag?: number }) {
    return this.products.wijzigStatiegeldSoort(id, body ?? {});
  }

  // GET /producten/barcode/5410228123456  -> product voor de kassa
  @Get('barcode/:barcode')
  findByBarcode(@Param('barcode') barcode: string) {
    return this.products.findByBarcode(barcode);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.products.findOne(id);
  }

  // POST /producten  -> nieuw product aanmaken
  @Post()
  create(@Body() body: ProductInput) {
    return this.products.create(body);
  }

  // PATCH /producten/:id  -> product bewerken
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: ProductInput) {
    return this.products.update(id, body);
  }

  // PATCH /producten/:id/webshop  -> snel in/uit de webshop zetten
  @Patch(':id/webshop')
  setWebshop(@Param('id') id: string, @Body() body: { zichtbaar: boolean }) {
    return this.products.setWebshop(id, body.zichtbaar);
  }

  // PATCH /producten/:id/barcode { barcode, vervang? }  -> aan de kassa een onbekende streepjescode
  // aan een bestaand artikel koppelen (alle medewerkers, zoals een nieuw artikel aanmaken)
  @Patch(':id/barcode')
  zetBarcode(@Param('id') id: string, @Body() body: { barcode: string; vervang?: boolean }) {
    return this.products.zetBarcode(id, body?.barcode, body?.vervang);
  }

  // PATCH /producten/:id/allergenen  -> allergenen snel invullen vanuit het assortiment
  @Patch(':id/allergenen')
  setAllergenen(@Param('id') id: string, @Body() body: { allergenen: string | null }) {
    return this.products.setAllergenen(id, body?.allergenen ?? null);
  }

  // PATCH /producten/:id/categorie { categorieId }  -> snel van categorie veranderen (alle medewerkers)
  @Patch(':id/categorie')
  zetCategorie(@Param('id') id: string, @Body() body: { categorieId?: string | null }) {
    return this.products.zetCategorie(id, body?.categorieId ?? null);
  }

  // DELETE /producten/:id  -> product verwijderen (alle medewerkers); met verkoophistoriek = deactiveren
  @Delete(':id')
  verwijder(@Param('id') id: string) {
    return this.products.verwijder(id);
  }
}
