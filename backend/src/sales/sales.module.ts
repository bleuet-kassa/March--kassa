import { Module } from '@nestjs/common';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';
import { VerkoopfacturenModule } from '../verkoopfacturen/verkoopfacturen.module';
import { ScradaModule } from '../scrada/scrada.module';

@Module({
  // Facturen: factuur meteen aanmaken bij "Factuur" aan de kassa. Scrada: de startdatum, om te
  // weten of een afgesloten dag bij een correctie van de betaalwijze nog mee mag schuiven.
  imports: [VerkoopfacturenModule, ScradaModule],
  controllers: [SalesController],
  providers: [SalesService],
  exports: [SalesService],
})
export class SalesModule {}
