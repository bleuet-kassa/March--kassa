import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Recht } from '../auth/auth.guard';
import { OverlegService, type Wie } from './overleg.service';

const wie = (req: any): Wie => ({ id: String(req.user.sub), naam: String(req.user.naam ?? '') });

// Overleg: enkel voor beheerders en voor wie van een beheerder de toegang "overleg" kreeg.
@Recht('overleg')
@Controller('overleg')
export class OverlegController {
  constructor(private readonly overleg: OverlegService) {}

  @Get()
  gesprek(@Req() req: any, @Query('voor') voor?: string) { return this.overleg.gesprek(wie(req), voor); }
  @Get('stand')
  stand(@Req() req: any) { return this.overleg.stand(wie(req)); }
  @Get('nieuw')
  nieuw(@Req() req: any, @Query('sinds') sinds?: string) { return this.overleg.nieuw(wie(req), sinds); }
  // lijst = OPEN | MIJN | KLAAR | ZOEK
  @Get('onderwerpen')
  onderwerpen(@Req() req: any, @Query('lijst') lijst?: string, @Query('zoek') zoek?: string) { return this.overleg.onderwerpen(wie(req), lijst, zoek); }

  @Post()
  plaats(@Req() req: any, @Body() body: any) { return this.overleg.plaats(wie(req), body); }
  @Post('gelezen')
  gelezen(@Req() req: any, @Body() body: any) { return this.overleg.gelezen(wie(req), body?.tot); }
  @Patch(':id')
  wijzig(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.overleg.wijzig(wie(req), id, body); }
  @Delete(':id')
  trekIn(@Req() req: any, @Param('id') id: string) { return this.overleg.trekIn(wie(req), id); }
}
