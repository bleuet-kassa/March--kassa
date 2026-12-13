import { Module } from '@nestjs/common';
import { MetaController } from './meta.controller';
import { MetaService } from './meta.service';
import { IndelingController } from './indeling.controller';
import { IndelingService } from './indeling.service';

@Module({
  controllers: [IndelingController, MetaController],
  providers: [MetaService, IndelingService],
})
export class MetaModule {}
