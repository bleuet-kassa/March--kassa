import { Body, Controller, Delete, Get, Put, Req } from '@nestjs/common';
import { Rollen } from '../auth/auth.guard';
import { MailService } from './mail.service';

// De mailbox waarmee de kassa mailt. Enkel een beheerder; het wachtwoord komt nooit terug naar het scherm.
@Rollen('BEHEER', 'BEHEERDER')
@Controller('mail')
export class MailController {
  constructor(private readonly mail: MailService) {}

  @Get('instelling')
  instelling() { return this.mail.instelling(); }
  @Put('instelling')
  stelIn(@Req() req: any, @Body() body: any) { return this.mail.stelIn(body, req.user?.naam ?? null); }
  @Delete('instelling')
  wis() { return this.mail.wis(); }
}
