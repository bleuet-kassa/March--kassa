import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { FeestController } from './feest.controller';
import { FeestService } from './feest.service';

// Feestbestellingen (feestmenu's). Bewust zonder SalesModule: hier wordt nooit een verkoop geboekt.
@Module({ imports: [MailModule], controllers: [FeestController], providers: [FeestService] })
export class FeestModule {}
