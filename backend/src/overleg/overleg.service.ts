import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { effectieveRechten } from '../common/rechten';

export type Wie = { id: string; naam: string };

const SOORTEN = ['BERICHT', 'VRAAG', 'AANPASSING'];
const OP_TE_VOLGEN = ['VRAAG', 'AANPASSING'];
const STATUS: Record<string, string> = { OPEN: 'zette dit terug op Open', BEZIG: 'is hiermee bezig', KLAAR: 'heeft dit afgehandeld' };
const SOORT_NAAM: Record<string, string> = { BERICHT: 'Bericht', VRAAG: 'Vraag', AANPASSING: 'Aanpassing' };
const MAX_TEKST = 4000;
const PER_KEER = 50;

const MET_ONDERWERP = { onderwerp: { select: { id: true, nr: true, soort: true, tekst: true, door: true, doorId: true, ingetrokkenOp: true } } } satisfies Prisma.OverlegBerichtInclude;
type Rij = Prisma.OverlegBerichtGetPayload<{ include: typeof MET_ONDERWERP }>;
type Kaal = Prisma.OverlegBerichtGetPayload<object>;

// Overleg: één gedeeld gesprek voor wie de toegang "overleg" heeft. Vragen en aanpassingen
// blijven op de lijst staan tot iemand ze afhandelt. Er wordt nooit iets gewist.
@Injectable()
export class OverlegService {
  private readonly log = new Logger(OverlegService.name);
  constructor(private prisma: PrismaService, private push: PushService) {}

  // Wie meeleest: beheerders, en accounts met de toegang "overleg".
  async leden(): Promise<Wie[]> {
    const rijen = await this.prisma.gebruiker.findMany({ where: { actief: true }, select: { id: true, naam: true, rol: true, rechten: true }, orderBy: { naam: 'asc' } });
    return rijen.filter((g) => effectieveRechten(g.rol, g.rechten).includes('overleg')).map((g) => ({ id: g.id, naam: g.naam }));
  }

  // Teller voor het menu.
  async stand(ik: Wie) {
    const tot = (await this.prisma.overlegGelezen.findUnique({ where: { gebruikerId: ik.id } }))?.totNr ?? 0;
    const open = { onderwerpId: null, status: { in: ['OPEN', 'BEZIG'] }, ingetrokkenOp: null };
    const [ongelezen, openAantal, voorMij] = await Promise.all([
      this.prisma.overlegBericht.count({ where: { nr: { gt: tot }, doorId: { not: ik.id }, ingetrokkenOp: null } }),
      this.prisma.overlegBericht.count({ where: open }),
      this.prisma.overlegBericht.count({ where: { ...open, voorId: ik.id } }),
    ]);
    return { ongelezen, open: openAantal, voorMij, gelezenTot: tot };
  }

  // Het gesprek, oudste bovenaan. voor = enkel berichten vóór dit nummer (oudere laden).
  async gesprek(ik: Wie, voor?: string) {
    const nu = new Date();
    const grens = Number(voor);
    const rijen = await this.prisma.overlegBericht.findMany({
      where: Number.isInteger(grens) && grens > 0 ? { nr: { lt: grens } } : {},
      orderBy: { nr: 'desc' }, take: PER_KEER + 1, include: MET_ONDERWERP,
    });
    const [leden, stand] = await Promise.all([this.leden(), this.stand(ik)]);
    return { berichten: rijen.slice(0, PER_KEER).reverse().map((r) => this.toon(r)), meer: rijen.length > PER_KEER, leden, stand, nu: nu.toISOString() };
  }

  // Alles wat nieuw of gewijzigd is sinds het vorige verzoek. Enkele seconden overlap, zodat een
  // bericht dat net op dat moment bewaard werd niet gemist wordt; het scherm voegt samen op id.
  async nieuw(ik: Wie, sinds?: string) {
    const nu = new Date();
    const vanaf = new Date(String(sinds ?? ''));
    if (Number.isNaN(vanaf.getTime())) throw new BadRequestException('Ongeldig tijdstip.');
    const rijen = await this.prisma.overlegBericht.findMany({ where: { updatedAt: { gte: new Date(vanaf.getTime() - 5000) } }, orderBy: { nr: 'asc' }, include: MET_ONDERWERP });
    return { berichten: rijen.map((r) => this.toon(r)), stand: await this.stand(ik), nu: nu.toISOString() };
  }

  // Opvolglijst en zoeken: het bovenste bericht van elke draad, met alle reacties erbij.
  async onderwerpen(ik: Wie, lijst?: string, zoek?: string) {
    const z = String(zoek ?? '').trim().slice(0, 100);
    const bevat = { contains: z.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }; // % en _ zijn gewone tekens, geen jokers
    let where: Prisma.OverlegBerichtWhereInput;
    if (lijst === 'ZOEK') {
      if (z.length < 2) return { onderwerpen: [] };
      where = { onderwerpId: null, OR: [{ tekst: bevat, ingetrokkenOp: null }, { reacties: { some: { tekst: bevat, ingetrokkenOp: null, soort: { not: 'STATUS' } } } }] };
    } else if (lijst === 'KLAAR') where = { onderwerpId: null, status: 'KLAAR', ingetrokkenOp: null };
    else where = { onderwerpId: null, status: { in: ['OPEN', 'BEZIG'] }, ingetrokkenOp: null, ...(lijst === 'MIJN' ? { voorId: ik.id } : {}) };
    const rijen = await this.prisma.overlegBericht.findMany({
      where, take: 100, orderBy: lijst === 'KLAAR' ? { statusOp: 'desc' } : lijst === 'ZOEK' ? { nr: 'desc' } : { nr: 'asc' },
      include: { ...MET_ONDERWERP, reacties: { orderBy: { nr: 'asc' } } },
    });
    return { onderwerpen: rijen.map((r) => ({ ...this.toon(r), reacties: r.reacties.map((x) => this.toon({ ...x, onderwerp: null })) })) };
  }

  async plaats(ik: Wie, body: { tekst?: unknown; soort?: unknown; voorId?: unknown; onderwerpId?: unknown; sleutel?: unknown }) {
    const tekst = this.leesTekst(body?.tekst);
    const sleutel = typeof body?.sleutel === 'string' && /^[\w-]{8,60}$/.test(body.sleutel) ? body.sleutel : null;
    const alGeplaatst = async () => {
      const b = sleutel ? await this.prisma.overlegBericht.findUnique({ where: { sleutel }, include: MET_ONDERWERP }) : null;
      return b && b.doorId === ik.id ? this.toon(b) : null;
    };
    const bestaat = await alGeplaatst();
    if (bestaat) return bestaat;

    const leden = await this.leden();
    let onderwerpId: string | null = null;
    let soort = SOORTEN.includes(String(body?.soort)) ? String(body.soort) : 'BERICHT';
    if (body?.onderwerpId) {
      const doel = await this.prisma.overlegBericht.findUnique({ where: { id: String(body.onderwerpId) }, select: { id: true, onderwerpId: true } });
      if (!doel) throw new NotFoundException('Het bericht waarop je reageert, bestaat niet.');
      onderwerpId = doel.onderwerpId ?? doel.id; // een reactie op een reactie hoort bij dezelfde draad
      soort = 'BERICHT';
    }
    const volgen = OP_TE_VOLGEN.includes(soort);
    const voorId = volgen ? this.leesVoor(body?.voorId, leden) : null;
    let rij: Rij;
    try {
      rij = await this.prisma.overlegBericht.create({
        data: { sleutel, soort, tekst, onderwerpId, status: volgen ? 'OPEN' : null, voorId, doorId: ik.id, door: ik.naam },
        include: MET_ONDERWERP,
      });
    } catch (e) {
      // Twee keer tegelijk verstuurd (dubbele tik): het eerste bericht volstaat.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      const b = await alGeplaatst();
      if (b) return b;
      throw new ConflictException('Dit bericht kon niet verstuurd worden. Probeer opnieuw.');
    }
    // De melding mag het versturen niet ophouden of doen mislukken.
    const kop = onderwerpId ? 'reageert' : volgen ? SOORT_NAAM[soort].toLowerCase() + (voorId ? ` voor ${leden.find((l) => l.id === voorId)?.naam ?? ''}` : '') : '';
    void this.push.naarGebruikers(leden.filter((l) => l.id !== ik.id).map((l) => l.id), {
      titel: `Overleg: ${ik.naam}${kop ? ` (${kop})` : ''}`, tekst: tekst.length > 140 ? `${tekst.slice(0, 139)}…` : tekst, url: '/kassa/overleg', tag: 'overleg',
    }).catch((e) => this.log.warn(`Melding van het overleg niet vertrokken: ${e instanceof Error ? e.message : e}`));
    return this.toon(rij);
  }

  // Tekst aanpassen: enkel eigen berichten. Status, toewijzing en soort: iedereen die meeleest.
  async wijzig(ik: Wie, id: string, body: { tekst?: unknown; status?: unknown; voorId?: unknown; soort?: unknown }) {
    const b = await this.haal(id);
    const data: Prisma.OverlegBerichtUncheckedUpdateInput = {};
    if (body?.tekst !== undefined) {
      if (b.doorId !== ik.id) throw new ForbiddenException('Je kan enkel je eigen berichten aanpassen.');
      const tekst = this.leesTekst(body.tekst);
      if (tekst !== b.tekst) { data.tekst = tekst; data.bewerktOp = new Date(); }
    }
    const isOnderwerp = !b.onderwerpId && b.soort !== 'STATUS';
    if (body?.soort !== undefined) {
      const soort = String(body.soort);
      if (!isOnderwerp || !SOORTEN.includes(soort)) throw new BadRequestException('Dit bericht kan je niet laten opvolgen.');
      data.soort = soort;
      if (!OP_TE_VOLGEN.includes(soort)) { data.status = null; data.voorId = null; data.statusDoor = null; data.statusOp = null; }
      else if (!b.status) data.status = 'OPEN';
    }
    const volgt = OP_TE_VOLGEN.includes(String(data.soort ?? b.soort));
    if (body?.voorId !== undefined) {
      if (!isOnderwerp || !volgt) throw new BadRequestException('Enkel een vraag of aanpassing kan je aan iemand toewijzen.');
      data.voorId = this.leesVoor(body.voorId, await this.leden());
    }
    if (Object.keys(data).length) await this.prisma.overlegBericht.update({ where: { id }, data });
    if (body?.status !== undefined) {
      const status = String(body.status);
      if (!isOnderwerp || !volgt || !STATUS[status]) throw new BadRequestException('Enkel een vraag of aanpassing heeft een status.');
      // In één beweging, en enkel als de status echt verandert: twee keer tikken geeft één regel in het gesprek.
      await this.prisma.$transaction(async (tx) => {
        const r = await tx.overlegBericht.updateMany({ where: { id, NOT: { status } }, data: { status, statusDoor: ik.naam, statusOp: new Date(), updatedAt: new Date() } });
        if (r.count) await tx.overlegBericht.create({ data: { soort: 'STATUS', tekst: STATUS[status], onderwerpId: id, doorId: ik.id, door: ik.naam } });
      });
    }
    return this.toon(await this.prisma.overlegBericht.findUniqueOrThrow({ where: { id }, include: MET_ONDERWERP }));
  }

  // Intrekken: de tekst verdwijnt voor iedereen, de plaats in het gesprek blijft.
  async trekIn(ik: Wie, id: string) {
    const b = await this.haal(id);
    if (b.doorId !== ik.id) throw new ForbiddenException('Je kan enkel je eigen berichten intrekken.');
    return this.toon(await this.prisma.overlegBericht.update({ where: { id }, data: { ingetrokkenOp: new Date() }, include: MET_ONDERWERP }));
  }

  async gelezen(ik: Wie, tot: unknown) {
    const nr = Number(tot);
    if (!Number.isInteger(nr) || nr < 0) throw new BadRequestException('Ongeldig nummer.');
    const hoogste = (await this.prisma.overlegBericht.aggregate({ _max: { nr: true } }))._max.nr ?? 0;
    const totNr = Math.min(nr, hoogste);
    await this.prisma.overlegGelezen.upsert({ where: { gebruikerId: ik.id }, create: { gebruikerId: ik.id, totNr }, update: {} });
    // Nooit terug: een tweede toestel dat achterloopt, maakt gelezen berichten niet weer ongelezen.
    await this.prisma.overlegGelezen.updateMany({ where: { gebruikerId: ik.id, totNr: { lt: totNr } }, data: { totNr } });
    return this.stand(ik);
  }

  private leesTekst(t: unknown) {
    const tekst = typeof t === 'string' ? t.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim() : '';
    if (!tekst) throw new BadRequestException('Schrijf eerst een bericht.');
    if (tekst.length > MAX_TEKST) throw new BadRequestException(`Dit bericht is te lang (${tekst.length} tekens, hoogstens ${MAX_TEKST}). Splits het in twee.`);
    return tekst;
  }
  private leesVoor(v: unknown, leden: Wie[]) {
    if (v == null || v === '') return null;
    if (!leden.some((l) => l.id === v)) throw new BadRequestException('Die persoon leest niet mee in het overleg.');
    return String(v);
  }
  private async haal(id: string): Promise<Kaal> {
    const b = await this.prisma.overlegBericht.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('Bericht niet gevonden.');
    if (b.soort === 'STATUS') throw new BadRequestException('Deze regel maakte de kassa zelf; die kan je niet aanpassen.');
    if (b.ingetrokkenOp) throw new BadRequestException('Dit bericht is ingetrokken.');
    return b;
  }
  private toon(r: Rij) {
    const o = r.onderwerp;
    return {
      id: r.id, nr: r.nr, soort: r.soort, tekst: r.ingetrokkenOp ? '' : r.tekst, ingetrokken: !!r.ingetrokkenOp, bewerktOp: r.ingetrokkenOp ? null : r.bewerktOp,
      status: r.status, statusDoor: r.statusDoor, statusOp: r.statusOp, voorId: r.voorId, doorId: r.doorId, door: r.door, createdAt: r.createdAt,
      onderwerpId: r.onderwerpId, onderwerp: o ? { id: o.id, nr: o.nr, soort: o.soort, door: o.door, tekst: o.ingetrokkenOp ? '' : o.tekst.slice(0, 160) } : null,
    };
  }
}
