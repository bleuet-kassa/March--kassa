import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { SalesModule } from '../sales/sales.module';
import { FeestController } from './feest.controller';
import { FeestService } from './feest.service';
import { KeuzeController } from './keuze.controller';
import { KeuzeService } from './keuze.service';

// Feestbestellingen (feestmenu's). SalesModule: enkel om het kassaticket te tonen na het innen.
@Module({ imports: [MailModule, SalesModule], controllers: [FeestController, KeuzeController], providers: [FeestService, KeuzeService] })
export class FeestModule {}
