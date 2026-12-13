import { Module } from '@nestjs/common';
import { PushModule } from '../push/push.module';
import { OverlegController } from './overleg.controller';
import { OverlegService } from './overleg.service';

@Module({ imports: [PushModule], controllers: [OverlegController], providers: [OverlegService] })
export class OverlegModule {}
