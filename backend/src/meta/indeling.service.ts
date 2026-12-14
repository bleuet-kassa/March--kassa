import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { mcReden, type McAfdeling } from '../common/maaltijdcheque';

type Db = Prisma.TransactionClient;

// Namen waar het programma zelf naar zoekt: die blijven zoals ze zijn.
const VASTE_AFDELING: Record<string, string> = { feestmenu: 'de Feestbestellingen halen hier hun menu\'s' };
const VASTE_CATEGORIE: Record<string, string> = {
  statiegeld: 'de kassa zet hier het leeggoed in', levering: 'de webshop zet hier de leverkosten in', voorschotten: 'de Feestbestellingen zetten hier de voorschotten in',
};
const vastAfdeling = (naam: string) => VASTE_AFDELING[naam.trim().toLowerCase()] ?? null;
const vastCategorie = (naam: string) => VASTE_CATEGORIE[naam.trim().toLowerCase()] ?? null;

// Wat van de naam van een afdeling afhangt (common/tht.ts, WebshopPubliek.tsx, livegang.service.ts).
const ZONDER_ALLERGENEN = ['onderhoudsproducten', 'private hygiëne', 'lifestyle'];
const zonderAllergenen = (naam?: string | null) => ZONDER_ALLERGENEN.includes((naam ?? '').trim().toLowerCase());
const isWijn = (naam: string) => /^wijn/i.test(naam.trim());
const zonderTht = (naam: string) => /^(onderhoud|private hygi|lifestyle|groente|wijn)/i.test(naam.trim());

// Afdelingen en categorieën van de artikels wijzigen of verwijderen (enkel beheerders). Artikels
// gaan daarbij nooit verloren: ze verhuizen mee of krijgen een andere plaats. Verkopen, bedragen en
// btw blijven onaangeroerd.
@Injectable()
export class IndelingService {
  constructor(private prisma: PrismaService) {}

  async lijst() {
    const [afdelingen, categorieen, perAfd, perCat] = await Promise.all([
      this.prisma.afdeling.findMany({ orderBy: [{ volgorde: 'asc' }, { naam: 'asc' }], select: { id: true, naam: true, maaltijdcheque: true } }),
      this.prisma.categorie.findMany({ orderBy: { naam: 'asc' }, select: { id: true, naam: true, afdelingId: true } }),
      this.prisma.product.groupBy({ by: ['afdelingId', 'actief'], _count: { _all: true } }),
      this.prisma.product.groupBy({ by: ['categorieId', 'actief'], _count: { _all: true } }),
    ]);
    const tel = (rijen: { actief: boolean; _count: { _all: number } }[]) => ({
      artikels: rijen.filter((r) => r.actief).reduce((s, r) => s + r._count._all, 0), oud: rijen.filter((r) => !r.actief).reduce((s, r) => s + r._count._all, 0),
    });
    return {
      afdelingen: afdelingen.map((a) => ({ ...a, vast: vastAfdeling(a.naam), ...tel(perAfd.filter((r) => r.afdelingId === a.id)) })),
      categorieen: categorieen.map((c) => ({ ...c, vast: vastCategorie(c.naam), ...tel(perCat.filter((r) => r.categorieId === c.id)) })),
    };
  }

  async nieuweAfdeling(body: { naam?: unknown }) {
    const naam = this.leesNaam(body?.naam);
    await this.uniek('afdeling', naam);
    await this.schrijf(() => this.prisma.afdeling.create({ data: { naam } }));
    return this.lijst();
  }

  async nieuweCategorie(body: { naam?: unknown; afdelingId?: unknown }) {
    const naam = this.leesNaam(body?.naam);
    const afdeling = await this.haalAfdeling(this.prisma, body?.afdelingId);
    await this.uniek('categorie', naam);
    await this.schrijf(() => this.prisma.categorie.create({ data: { naam, afdelingId: afdeling.id } }));
    return this.lijst();
  }

  // Maaltijdcheques aan of uit kan bij elke afdeling, ook bij een die haar naam moet houden.
  async wijzigAfdeling(id: string, body: { naam?: unknown; maaltijdcheque?: unknown; forceer?: unknown }) {
    const a = await this.haalAfdeling(this.prisma, id);
    if (typeof body?.maaltijdcheque === 'boolean' && body.maaltijdcheque !== a.maaltijdcheque) await this.schrijf(() => this.prisma.afdeling.update({ where: { id }, data: { maaltijdcheque: body.maaltijdcheque as boolean } }));
    if (body?.naam === undefined) return this.lijst();
    const naam = this.leesNaam(body.naam);
    if (naam === a.naam) return this.lijst();
    const vast = vastAfdeling(a.naam);
    if (vast) throw new BadRequestException(`"${a.naam}" kan je niet hernoemen: ${vast}.`);
    await this.uniek('afdeling', naam, id);
    const gevolgen: string[] = [];
    if (zonderAllergenen(a.naam) !== zonderAllergenen(naam)) gevolgen.push(zonderAllergenen(naam) ? 'de webshop toont bij deze artikels geen allergenen meer' : 'de webshop toont bij deze artikels voortaan ook allergenen');
    if (zonderTht(a.naam) !== zonderTht(naam) || isWijn(a.naam) !== isWijn(naam)) gevolgen.push(zonderTht(naam) ? 'nieuwe artikels krijgen standaard geen houdbaarheidsdatum meer' : 'nieuwe artikels vragen standaard een houdbaarheidsdatum bij ontvangst');
    gevolgen.push(...await this.mcGevolgen(this.prisma, this.uitAfdeling(id), { naam, maaltijdcheque: a.maaltijdcheque }));
    this.bevestig(gevolgen, body?.forceer, `Als "${a.naam}" voortaan "${naam}" heet`);
    await this.schrijf(() => this.prisma.afdeling.update({ where: { id }, data: { naam } }));
    return this.lijst();
  }

  async wijzigCategorie(id: string, body: { naam?: unknown; afdelingId?: unknown; forceer?: unknown }) {
    const c = await this.haalCategorie(this.prisma, id);
    const naam = body?.naam === undefined ? c.naam : this.leesNaam(body.naam);
    const doel = body?.afdelingId === undefined || body.afdelingId === c.afdelingId ? null : await this.haalAfdeling(this.prisma, body.afdelingId);
    if (naam === c.naam && !doel) return this.lijst();
    const vast = vastCategorie(c.naam);
    if (vast) throw new BadRequestException(`"${c.naam}" kan je niet wijzigen: ${vast}.`);
    if (naam !== c.naam) await this.uniek('categorie', naam, id);
    if (doel) this.bevestig([...this.verhuisGevolgen([c.afdeling?.naam], doel.naam), ...await this.mcGevolgen(this.prisma, { categorieId: id }, doel)], body?.forceer, `Als "${c.naam}" naar "${doel.naam}" verhuist`);
    await this.schrijf(() => this.prisma.$transaction(async (tx) => {
      await tx.categorie.update({ where: { id }, data: { naam, ...(doel ? { afdelingId: doel.id } : {}) } });
      // De afdeling volgt de categorie: de artikels staan daarna onder de juiste tegel in de kassa.
      if (doel) await tx.product.updateMany({ where: { categorieId: id }, data: { afdelingId: doel.id } });
    }));
    return this.lijst();
  }

  // naarId = de afdeling die de categorieën en artikels overneemt (verplicht als er nog iets in zit).
  async verwijderAfdeling(id: string, body: { naarId?: unknown; forceer?: unknown }) {
    const melding = await this.prisma.$transaction(async (tx) => {
      const a = await this.haalAfdeling(tx, id);
      const vast = vastAfdeling(a.naam);
      if (vast) throw new BadRequestException(`"${a.naam}" kan je niet verwijderen: ${vast}.`);
      const [artikels, categorieen] = [await tx.product.count({ where: { afdelingId: id } }), await tx.categorie.count({ where: { afdelingId: id } })];
      let naar = '';
      if (artikels || categorieen) {
        if (!body?.naarId) throw new BadRequestException(`In "${a.naam}" zitten nog artikels of categorieën. Kies eerst naar welke afdeling die gaan.`);
        if (body.naarId === id) throw new BadRequestException('Kies een andere afdeling.');
        const doel = await this.haalAfdeling(tx, body.naarId);
        this.bevestig([...this.verhuisGevolgen([a.naam], doel.naam), ...await this.mcGevolgen(tx, this.uitAfdeling(id), doel)], body?.forceer, `Als alles uit "${a.naam}" naar "${doel.naam}" verhuist`);
        await tx.categorie.updateMany({ where: { afdelingId: id }, data: { afdelingId: doel.id } });
        await tx.product.updateMany({ where: { afdelingId: id }, data: { afdelingId: doel.id } });
        naar = ` Alles wat erin zat, staat nu in "${doel.naam}".`;
      }
      await tx.afdeling.delete({ where: { id } });
      return `Afdeling "${a.naam}" is verwijderd.${naar}`;
    });
    return { ...(await this.lijst()), melding };
  }

  // naarId = de categorie die de artikels overneemt; null = de artikels hebben daarna geen categorie.
  async verwijderCategorie(id: string, body: { naarId?: unknown; forceer?: unknown }) {
    const melding = await this.prisma.$transaction(async (tx) => {
      const c = await this.haalCategorie(tx, id);
      const vast = vastCategorie(c.naam);
      if (vast) throw new BadRequestException(`"${c.naam}" kan je niet verwijderen: ${vast}.`);
      const artikels = await tx.product.findMany({ where: { categorieId: id }, select: { afdeling: { select: { naam: true } } } });
      let naar = '';
      if (artikels.length) {
        if (body?.naarId === undefined) throw new BadRequestException(`In "${c.naam}" zitten nog artikels. Kies eerst naar welke categorie die gaan.`);
        if (body.naarId === id) throw new BadRequestException('Kies een andere categorie.');
        if (body.naarId === null) {
          // Artikels die hun afdeling enkel via de categorie hadden, houden die: anders staan ze nergens meer in de kassa.
          if (c.afdelingId) await tx.product.updateMany({ where: { categorieId: id, afdelingId: null }, data: { afdelingId: c.afdelingId } });
          await tx.product.updateMany({ where: { categorieId: id }, data: { categorieId: null } });
          naar = ' De artikels staan nu zonder categorie in hun afdeling.';
        } else {
          const doel = await this.haalCategorie(tx, body.naarId);
          if (doel.afdeling) this.bevestig([...this.verhuisGevolgen(artikels.map((p) => p.afdeling?.naam ?? c.afdeling?.naam), doel.afdeling.naam), ...await this.mcGevolgen(tx, { categorieId: id }, doel.afdeling)], body?.forceer, `Als de artikels naar "${doel.naam}" verhuizen`);
          await tx.product.updateMany({ where: { categorieId: id }, data: { categorieId: doel.id, ...(doel.afdelingId ? { afdelingId: doel.afdelingId } : {}) } });
          naar = ` De artikels staan nu in "${doel.naam}".`;
        }
      }
      await tx.categorie.delete({ where: { id } });
      return `Categorie "${c.naam}" is verwijderd.${naar}`;
    });
    return { ...(await this.lijst()), melding };
  }

  // --- Hulpjes ---
  private verhuisGevolgen(van: (string | null | undefined)[], naar: string) {
    const uit: string[] = [];
    if (zonderAllergenen(naar) && van.some((v) => !zonderAllergenen(v))) uit.push('de webshop toont bij deze artikels geen allergenen meer');
    if (!vastAfdeling(naar) && van.some((v) => v && vastAfdeling(v))) uit.push('deze artikels staan niet meer bij de menu\'s in de Feestbestellingen');
    return uit;
  }
  // Alles wat in een afdeling zit, ook wat er enkel via zijn categorie in zit.
  private uitAfdeling(id: string): Prisma.ProductWhereInput {
    return { OR: [{ afdelingId: id }, { afdelingId: null, categorie: { afdelingId: id } }] };
  }
  // Of iets met maaltijdcheques betaald mag worden, hangt mee af van de afdeling.
  private async mcGevolgen(db: Db, waar: Prisma.ProductWhereInput, doel: McAfdeling): Promise<string[]> {
    const artikels = await db.product.findMany({
      where: { AND: [waar, { actief: true }] },
      select: { isStatiegeld: true, isAlcohol: true, interneCode: true, maaltijdcheque: true, btwTarief: { select: { percentage: true } }, afdeling: true, categorie: { select: { afdeling: true } } },
    });
    let wel = 0, niet = 0;
    for (const p of artikels) {
      const nu = !mcReden(p, p.afdeling ?? p.categorie?.afdeling), straks = !mcReden(p, doel);
      if (straks && !nu) wel++;
      if (nu && !straks) niet++;
    }
    const zin = (n: number, hoe: string) => (n ? [`${n} ${n === 1 ? 'artikel telt' : 'artikels tellen'} ${hoe} mee voor maaltijdcheques`] : []);
    return [...zin(wel, 'dan wel'), ...zin(niet, 'dan niet meer')];
  }
  private bevestig(gevolgen: string[], forceer: unknown, als: string) {
    if (gevolgen.length && forceer !== true) throw new ConflictException({ code: 'GEVOLGEN', kanForceren: true, message: `${als}: ${gevolgen.join(', en ')}. Toch doen?` });
  }
  private leesNaam(n: unknown) {
    const naam = typeof n === 'string' ? n.replace(/\s+/g, ' ').trim() : '';
    if (!naam) throw new BadRequestException('Geef een naam.');
    if (naam.length > 60) throw new BadRequestException('Die naam is te lang (hoogstens 60 tekens).');
    return naam;
  }
  private async uniek(wat: 'afdeling' | 'categorie', naam: string, behalve?: string) {
    const where = { naam: { equals: naam, mode: 'insensitive' as const }, ...(behalve ? { id: { not: behalve } } : {}) };
    const b = wat === 'afdeling' ? await this.prisma.afdeling.findFirst({ where }) : await this.prisma.categorie.findFirst({ where, include: { afdeling: { select: { naam: true } } } });
    if (!b) return;
    const plaats = 'afdeling' in b && b.afdeling ? ` (in ${(b.afdeling as { naam: string }).naam})` : '';
    throw new BadRequestException(`Er bestaat al een ${wat} "${b.naam}"${plaats}.${behalve ? ' Wil je ze samenvoegen, verwijder dan deze en laat de artikels naar de andere gaan.' : ''}`);
  }
  private async haalAfdeling(db: Db, id: unknown) {
    const a = typeof id === 'string' && id ? await db.afdeling.findUnique({ where: { id } }) : null;
    if (!a) throw new NotFoundException('Die afdeling bestaat niet (meer). Herlaad het scherm.');
    return a;
  }
  private async haalCategorie(db: Db, id: unknown) {
    const c = typeof id === 'string' && id ? await db.categorie.findUnique({ where: { id }, include: { afdeling: { select: { naam: true, maaltijdcheque: true } } } }) : null;
    if (!c) throw new NotFoundException('Die categorie bestaat niet (meer). Herlaad het scherm.');
    return c;
  }
  // Twee beheerders tegelijk met dezelfde naam: een gewone melding in plaats van een serverfout.
  private async schrijf(werk: () => Promise<unknown>) {
    try { await werk(); } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Die naam bestaat al.');
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException('Intussen verwijderd. Herlaad het scherm.');
      throw e;
    }
  }
}
