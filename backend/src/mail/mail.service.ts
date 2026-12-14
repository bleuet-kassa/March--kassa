import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { domainToASCII, domainToUnicode } from 'url';
import { PrismaService } from '../prisma/prisma.service';
import { ontsleutel, versleutel } from '../common/geheim';

// E-mail vanuit de kassa (bevestigingen, en de maandelijkse rekening van particulieren, die niet
// via Scrada/Peppol gaat). Een beheerder stelt de mailbox in op het scherm Instellingen van de
// feestbestellingen; het wachtwoord wordt versleuteld bewaard en nooit teruggegeven.
// Is daar niets ingesteld, dan gelden de omgevingsvariabelen op Render:
//   SMTP_HOST, SMTP_PORT (587 of 465), SMTP_USER, SMTP_PASS, SMTP_FROM (afzender),
//   optioneel SMTP_SECURE=true (bij poort 465).
type Config = { host: string; port: number; user?: string; pass?: string; from: string; secure: boolean; eisTls: boolean };
type Bewaard = { host: string; port: number; mailbox: string; gebruiker: string; naam: string; wachtwoord: string; op: string; door: string | null };

const SLEUTEL = 'mail.smtp';
export const COMBELL = { host: 'smtp-auth.mailprotect.be', port: 587 };
const POORTEN = [465, 587, 2525];
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const lokaal = (host: string) => host === '127.0.0.1' || host === 'localhost';

// marché.eu -> xn--march-fsa.eu: mailservers kennen enkel de technische schrijfwijze.
const technisch = (adres: string) => { const i = adres.lastIndexOf('@'); return `${adres.slice(0, i)}@${domainToASCII(adres.slice(i + 1)) || adres.slice(i + 1)}`; };
const leesbaar = (adres: string) => { const i = adres.lastIndexOf('@'); return `${adres.slice(0, i)}@${domainToUnicode(adres.slice(i + 1)) || adres.slice(i + 1)}`; };

@Injectable()
export class MailService implements OnModuleInit {
  private readonly log = new Logger(MailService.name);
  private kassa: Config | null = null; // ingesteld in de kassa (gaat voor op Render)

  constructor(private prisma: PrismaService) {}

  async onModuleInit() {
    // Een probleem hier mag de kassa nooit tegenhouden: dan is mailen gewoon uitgeschakeld.
    try { this.kassa = this.naarConfig(await this.lees()); }
    catch (e) { this.log.warn(`Mailinstelling niet gelezen: ${e instanceof Error ? e.message : e}`); }
  }

  private async lees(): Promise<Bewaard | null> {
    const rij = await this.prisma.instelling.findUnique({ where: { sleutel: SLEUTEL } });
    return rij ? (JSON.parse(rij.waarde) as Bewaard) : null;
  }
  private naarConfig(b: Bewaard | null): Config | null {
    if (!b) return null;
    return this.maakConfig(b, ontsleutel(b.wachtwoord));
  }
  private maakConfig(b: Omit<Bewaard, 'wachtwoord' | 'op' | 'door'>, pass: string): Config {
    return { host: b.host, port: b.port, user: b.gebruiker, pass, from: `"${b.naam.replace(/["\\]/g, '')}" <${technisch(b.mailbox)}>`, secure: b.port === 465, eisTls: b.port !== 465 && !lokaal(b.host) };
  }

  private vanRender(): Config | null {
    const host = process.env.SMTP_HOST?.trim();
    if (!host) return null;
    const port = Number(process.env.SMTP_PORT ?? 587) || 587;
    const user = process.env.SMTP_USER?.trim() || undefined;
    const pass = process.env.SMTP_PASS ?? undefined;
    const from = process.env.SMTP_FROM?.trim() || user || '';
    const secure = (process.env.SMTP_SECURE ?? '').toLowerCase() === 'true' || port === 465;
    return { host, port, user, pass, from, secure, eisTls: false };
  }
  config() { return this.kassa ?? this.vanRender(); }
  geconfigureerd() { return !!this.config(); }
  status() {
    const c = this.config();
    return { geconfigureerd: !!c, afzender: c?.from ?? null, host: c?.host ?? null };
  }

  // Wachtwoord enkel over een versleutelde verbinding, en niet eindeloos wachten op een server die zwijgt.
  private transport(c: Config) {
    return nodemailer.createTransport({
      host: c.host, port: c.port, secure: c.secure, requireTLS: c.eisTls,
      auth: c.user ? { user: c.user, pass: c.pass } : undefined,
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000,
    });
  }

  async verstuur(input: { naar: string | string[]; onderwerp: string; html: string; tekst?: string; antwoordAan?: string; bijlagen?: { filename: string; content: string | Buffer; contentType?: string; cid?: string }[] }) {
    const c = this.config();
    if (!c) throw new Error('E-mail is niet ingesteld (Feestbestellingen → Instellingen → Mail vanuit de kassa).');
    const info = await this.transport(c).sendMail({ from: c.from, to: input.naar, replyTo: input.antwoordAan, subject: input.onderwerp, html: input.html, text: input.tekst, attachments: input.bijlagen });
    this.log.log(`Mail naar ${input.naar}: ${input.onderwerp} (${info.messageId})`);
    return { messageId: info.messageId };
  }

  // --- Instellen in de kassa (enkel een beheerder) ------------------------------------------------
  async instelling() {
    const b = await this.lees().catch(() => null);
    const render = this.vanRender();
    return {
      werkt: this.geconfigureerd(), bron: this.kassa ? 'KASSA' : render ? 'RENDER' : null, afzender: this.config()?.from ?? null,
      // Wel bewaard, maar niet meer te ontsleutelen (AUTH_SECRET gewijzigd): opnieuw ingeven.
      opnieuw: !!b && !this.kassa,
      host: b?.host ?? COMBELL.host, port: b?.port ?? COMBELL.port, mailbox: b ? leesbaar(b.mailbox) : '', naam: b?.naam ?? 'Marché', op: b?.op ?? null, door: b?.door ?? null, combell: COMBELL,
    };
  }

  // Bewaart pas als de mailserver de aanmelding aanvaardt én de testmail vertrokken is.
  async stelIn(input: any, door: string | null) {
    const mailbox = String(input?.mailbox ?? '').trim();
    const naam = String(input?.naam ?? '').trim().replace(/[\r\n]+/g, ' ').slice(0, 80) || 'Marché';
    const host = String(input?.host ?? '').trim().toLowerCase() || COMBELL.host;
    const port = Number(input?.port ?? COMBELL.port);
    const testNaar = String(input?.testNaar ?? '').trim();
    if (!EMAIL.test(mailbox) || mailbox.length > 200) throw new BadRequestException('Geef het volledige adres van de mailbox.');
    if (/@marche\.eu$/i.test(mailbox)) throw new BadRequestException('marche.eu zonder accent is niet van jullie. Gebruik het adres op marché.eu, met accent.');
    if (!/^[a-z0-9.-]+$/.test(host) || host.length > 200) throw new BadRequestException('De naam van de mailserver klopt niet.');
    if (!POORTEN.includes(port)) throw new BadRequestException('Kies poort 587 of 465.');
    if (!EMAIL.test(testNaar) || testNaar.length > 200) throw new BadRequestException('Geef een mailadres voor de testmail.');
    let wachtwoord = String(input?.wachtwoord ?? '');
    if (wachtwoord.length > 500) throw new BadRequestException('Dat wachtwoord is te lang.');
    if (!wachtwoord) {
      // Het bewaarde wachtwoord geldt enkel voor dezelfde mailbox op dezelfde server.
      const oud = await this.lees();
      if (!oud || !this.kassa?.pass || oud.host !== host || technisch(oud.mailbox).toLowerCase() !== technisch(mailbox).toLowerCase()) throw new BadRequestException('Geef het wachtwoord van de mailbox.');
      wachtwoord = this.kassa.pass;
    }
    // Met een accent in het domein verschilt het per mailserver hoe de gebruikersnaam geschreven wordt.
    const namen = [...new Set([technisch(mailbox), leesbaar(mailbox)])];
    let fout: unknown = null;
    for (const gebruiker of namen) {
      const b = { host, port, mailbox: technisch(mailbox), gebruiker, naam };
      const nieuw = this.maakConfig(b, wachtwoord);
      const t = this.transport(nieuw);
      try {
        await t.verify();
        await t.sendMail({
          from: nieuw.from, to: testNaar, subject: 'De mail van de kassa werkt',
          text: `Deze testmail komt uit de kassa van ${naam}.\n\nBevestigingen aan klanten vertrekken vanaf nu via ${leesbaar(mailbox)}.`,
        });
        const waarde = JSON.stringify({ ...b, wachtwoord: versleutel(wachtwoord), op: new Date().toISOString(), door } satisfies Bewaard);
        await this.prisma.instelling.upsert({ where: { sleutel: SLEUTEL }, create: { sleutel: SLEUTEL, waarde }, update: { waarde } });
        this.kassa = nieuw;
        this.log.log(`Mail ingesteld door ${door ?? 'onbekend'} (${host}:${port})`);
        return this.instelling();
      } catch (e) {
        fout = e;
        if ((e as { code?: string })?.code !== 'EAUTH') break;
      } finally { t.close(); }
    }
    throw new BadRequestException(this.uitleg(fout, host, testNaar));
  }

  async wis() {
    await this.prisma.instelling.deleteMany({ where: { sleutel: SLEUTEL } });
    this.kassa = null;
    return this.instelling();
  }

  private uitleg(e: unknown, host: string, testNaar: string): string {
    const code = (e as { code?: string })?.code ?? '';
    const tekst = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    if (code === 'EAUTH') return 'De mailserver weigert de aanmelding. Kijk het mailadres en het wachtwoord van de mailbox na. Er is niets bewaard.';
    if (code === 'EENVELOPE') return `De aanmelding lukt, maar de testmail naar ${testNaar} werd geweigerd: ${tekst}. Er is niets bewaard.`;
    if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ENOTFOUND', 'ECONNREFUSED'].includes(code)) return `De mailserver ${host} antwoordt niet. Kijk de naam en de poort na. Er is niets bewaard. (${tekst})`;
    return `De testmail is niet vertrokken: ${tekst}. Er is niets bewaard.`;
  }
}
