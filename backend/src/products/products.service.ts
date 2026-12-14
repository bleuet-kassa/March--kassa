import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, Eenheid } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { genereerBarcode } from '../common/barcode';
import { mcReden } from '../common/maaltijdcheque';
import { leesFactor, prijsUitFactor } from '../common/prijsfactor';
import { thtStandaard } from '../common/tht';

// Gegevens om een product aan te maken of te bewerken (vanuit het beheerscherm).
export type ProductInput = {
  naam: string;
  omschrijving?: string | null;
  barcode?: string | null;
  interneCode?: string | null;
  verkoopprijs: number;
  inkoopprijs?: number | null;
  isAlcohol?: boolean;
  eenheid?: Eenheid;
  allergenen?: string | null;
  webshopZichtbaar?: boolean;
  fotoUrl?: string | null;
  btwTariefId: string;
  afdelingId?: string | null;
  categorieId?: string | null;
  leverancierId?: string | null;
  statiegeldProductId?: string | null; // de statiegeldsoort die bij dit artikel hoort
  thtNodig?: boolean; // THT verplicht bij ontvangst (niet meegestuurd = ongewijzigd / standaard aan)
  // Met maaltijdcheques te betalen: altijd, nooit of (leeg) vanzelf. Niet meegestuurd = ongewijzigd.
  maaltijdcheque?: boolean | null;
  // Vaste prijsfactor (niet meegestuurd = ongewijzigd; leeg = geen). Met factor en aankoopprijs
  // rekent de server de verkoopprijs zelf uit: aankoop × factor, naar boven op 5 cent.
  factor?: number | string | null;
  // De prijzen waarmee het formulier opende (enkel bij bewerken). Zijn ze intussen gewijzigd (een
  // factuur, een levering, een collega), dan zet een open formulier ze niet stil terug: zie update.
  prijsbasis?: { inkoopprijs?: number | string | null; verkoopprijs?: number | string | null; factor?: number | string | null } | null;
};

// De gewone databaseverbinding, of een lopende transactie.
type Db = PrismaService | Prisma.TransactionClient;

// De verkoopprijs volgens de factor als die er is (en een aankoopprijs), anders de ingegeven prijs.
function verkoopMetFactor(input: ProductInput, factor: number | null) {
  return factor != null && input.inkoopprijs != null && Number(input.inkoopprijs) > 0
    ? prijsUitFactor(Number(input.inkoopprijs), factor)
    : Number(input.verkoopprijs);
}

@Injectable()
export class ProductsService {
  constructor(private prisma: PrismaService) {}

  // mcReden: waarom het artikel niet met maaltijdcheques betaald kan worden (null = het kan wel).
  async findAll(zoek?: string) {
    const [producten, afdelingen] = await Promise.all([this.lijst(zoek), this.prisma.afdeling.findMany({ select: { id: true, naam: true, maaltijdcheque: true } })]);
    const perId = new Map(afdelingen.map((a) => [a.id, a]));
    return producten.map((p) => ({ ...p, mcReden: mcReden(p, p.afdeling ?? perId.get(p.categorie?.afdelingId ?? '')) }));
  }

  private lijst(zoek?: string) {
    return this.prisma.product.findMany({
      where: {
        actief: true,
        ...(zoek
          ? {
              OR: [
                { naam: { contains: zoek, mode: 'insensitive' } },
                { omschrijving: { contains: zoek, mode: 'insensitive' } },
                { barcode: { contains: zoek } },
                { interneCode: { contains: zoek, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true, voorraad: true },
      orderBy: { naam: 'asc' },
    });
  }

  // Vrij-bedrag-knoppen voor de kassa die voor iedereen zijn (Cadeaubon).
  speciaal() {
    return this.prisma.product.findMany({
      where: { actief: true, vrijePrijs: true },
      include: { btwTarief: true },
      orderBy: { naam: 'asc' },
    });
  }

  // Diversen per btw-voet: één vrij-bedrag-artikel per actief tarief boven 0%. De kassa toont de
  // knoppen enkel als een beheerder de rekening maakt (klantvraag 2026-12-14). De artikels blijven op
  // niet-actief staan, zodat ze nergens anders opduiken: niet bij Beheer, niet in het zoekvak van de
  // kassa en niet in de webshop. Ontbreekt er een voor een tarief, dan wordt het aangemaakt.
  async diversen() {
    const tarieven = await this.prisma.btwTarief.findMany({ where: { actief: true, percentage: { gt: 0 } }, orderBy: { percentage: 'asc' } });
    const uit: Prisma.ProductGetPayload<{ include: { btwTarief: true } }>[] = [];
    for (const t of tarieven) {
      const pct = Number(t.percentage);
      const interneCode = `DIV${pct}`;
      if (uit.some((p) => p.interneCode === interneCode)) continue; // twee tarieven met hetzelfde percentage
      // skipDuplicates: twee beheerders die de kassa tegelijk openen, maken samen één artikel.
      await this.prisma.product.createMany({ skipDuplicates: true, data: [{ naam: `Diversen ${String(pct).replace('.', ',')}%`, interneCode, verkoopprijs: 0, vrijePrijs: true, actief: false, webshopZichtbaar: false, thtNodig: false, btwTariefId: t.id }] });
      const p = await this.prisma.product.findUniqueOrThrow({ where: { interneCode }, include: { btwTarief: true } });
      // Nooit een knop tonen die aan een ander percentage zou aanrekenen dan erop staat.
      if (p.vrijePrijs && Number(p.btwTarief.percentage) === pct) uit.push(p);
    }
    return uit;
  }

  async findOne(id: string) {
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true, voorraad: { include: { locatie: true } } },
    });
    if (!p) throw new NotFoundException('Product niet gevonden.');
    return p;
  }

  // Zoek een product op barcode — de kern van het scannen aan de kassa. Een verwijderd artikel telt
  // niet mee: de kassa biedt dan aan om de code aan het juiste artikel te koppelen.
  async findByBarcode(barcode: string) {
    const product = await this.prisma.product.findUnique({
      where: { barcode },
      include: { btwTarief: true, afdeling: true, categorie: { include: { afdeling: true } } },
    });
    if (!product || !product.actief) {
      throw new NotFoundException(`Geen product met barcode ${barcode}`);
    }
    return { ...product, mcReden: mcReden(product, product.afdeling ?? product.categorie?.afdeling) };
  }

  // Genereert een vrije in-store EAN-13 (volgt op de hoogste bestaande 20-code).
  async nieuweBarcode(db: Db = this.prisma): Promise<string> {
    const prods = await db.product.findMany({
      where: { barcode: { startsWith: '20' } },
      select: { barcode: true },
    });
    let max = 0;
    for (const p of prods) {
      const b = p.barcode ?? '';
      if (/^20\d{11}$/.test(b)) {
        const seq = parseInt(b.substring(2, 12), 10);
        if (seq > max) max = seq;
      }
    }
    return genereerBarcode(max + 1);
  }

  // Omschrijving opschonen: leeg = geen omschrijving; niet meegestuurd = ongewijzigd.
  private omschrijving(waarde: string | null | undefined): string | null | undefined {
    if (waarde === undefined) return undefined;
    const tekst = (waarde ?? '').trim();
    if (tekst.length > 2000) throw new BadRequestException('De omschrijving is te lang (maximaal 2000 tekens).');
    return tekst || null;
  }

  create(input: ProductInput) {
    return this.createIn(this.prisma, input);
  }

  // Zelfde als create, maar binnen een lopende transactie (bv. een hele factuur in één keer).
  async createIn(db: Db, input: ProductInput) {
    await this.controleerUniek(input.barcode, input.interneCode, null, db);
    const barcode = input.barcode?.trim() || (await this.nieuweBarcode(db));
    const afdelingId = await this.bepaalAfdeling(input, db);
    const factor = leesFactor(input.factor);
    // THT nodig: zoals gekozen, anders volgens afdeling en categorie (ook voor artikels die aan de
    // kassa of bij het inlezen van een factuur ontstaan).
    const thtNodig = typeof input.thtNodig === 'boolean' ? input.thtNodig : await this.thtStandaardVoor(afdelingId, input.categorieId, input.naam, db);
    return db.product.create({
      data: {
        naam: input.naam,
        omschrijving: this.omschrijving(input.omschrijving),
        barcode,
        interneCode: input.interneCode || null,
        verkoopprijs: new Prisma.Decimal(verkoopMetFactor(input, factor)),
        factor: factor != null ? new Prisma.Decimal(factor) : null,
        inkoopprijs: input.inkoopprijs != null ? new Prisma.Decimal(input.inkoopprijs) : null,
        isAlcohol: input.isAlcohol ?? false,
        eenheid: input.eenheid ?? Eenheid.STUK,
        allergenen: input.allergenen || null,
        webshopZichtbaar: input.webshopZichtbaar ?? false,
        fotoUrl: input.fotoUrl ?? null,
        btwTariefId: input.btwTariefId,
        afdelingId,
        categorieId: input.categorieId || null,
        leverancierId: input.leverancierId || null,
        statiegeldProductId: input.statiegeldProductId || null,
        thtNodig,
        maaltijdcheque: typeof input.maaltijdcheque === 'boolean' ? input.maaltijdcheque : null,
      },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true },
    });
  }

  private async thtStandaardVoor(afdelingId: string | null, categorieId?: string | null, naam?: string, db: Db = this.prisma) {
    const a = afdelingId ? await db.afdeling.findUnique({ where: { id: afdelingId }, select: { naam: true } }) : null;
    const c = categorieId ? await db.categorie.findUnique({ where: { id: categorieId }, select: { naam: true } }) : null;
    return thtStandaard(a?.naam, c?.naam, naam);
  }

  // --- statiegeld ---------------------------------------------------------------
  // Een statiegeldsoort (bv. "Bierflesje € 0,10", "Bak € 4,50") is een product in de
  // categorie "Statiegeld": 0% BTW, vast bedrag, geen voorraad, geen korting.
  statiegeldSoorten() {
    return this.prisma.product.findMany({ where: { isStatiegeld: true, actief: true }, include: { btwTarief: true }, orderBy: [{ verkoopprijs: 'asc' }, { naam: 'asc' }] });
  }
  private async statiegeldBasis() {
    let btw = await this.prisma.btwTarief.findFirst({ where: { percentage: 0 } });
    if (!btw) btw = await this.prisma.btwTarief.create({ data: { naam: 'Statiegeld 0%', percentage: new Prisma.Decimal(0) } });
    let cat = await this.prisma.categorie.findFirst({ where: { naam: { equals: 'Statiegeld', mode: 'insensitive' } } });
    if (!cat) cat = await this.prisma.categorie.create({ data: { naam: 'Statiegeld' } });
    return { btwTariefId: btw.id, categorieId: cat.id };
  }
  async maakStatiegeldSoort(input: { naam: string; bedrag: number }) {
    const naam = String(input.naam ?? '').trim();
    const bedrag = Math.round(Number(input.bedrag) * 100) / 100;
    if (!naam) throw new BadRequestException('Geef een naam voor de statiegeldsoort (bv. "Bierflesje").');
    if (!(bedrag > 0)) throw new BadRequestException('Geef een geldig statiegeldbedrag.');
    const { btwTariefId, categorieId } = await this.statiegeldBasis();
    const volledigeNaam = /^statiegeld/i.test(naam) ? naam : `Statiegeld ${naam}`;
    return this.prisma.product.create({
      data: { naam: volledigeNaam, verkoopprijs: new Prisma.Decimal(bedrag), btwTariefId, categorieId, isStatiegeld: true, webshopZichtbaar: false },
      include: { btwTarief: true },
    });
  }
  async wijzigStatiegeldSoort(id: string, input: { naam?: string; bedrag?: number }) {
    const p = await this.prisma.product.findUnique({ where: { id } });
    if (!p || !p.isStatiegeld) throw new NotFoundException('Statiegeldsoort niet gevonden.');
    const bedrag = input.bedrag != null ? Math.round(Number(input.bedrag) * 100) / 100 : null;
    if (bedrag != null && !(bedrag > 0)) throw new BadRequestException('Geef een geldig statiegeldbedrag.');
    return this.prisma.product.update({
      where: { id },
      data: { ...(input.naam?.trim() ? { naam: input.naam.trim() } : {}), ...(bedrag != null ? { verkoopprijs: new Prisma.Decimal(bedrag) } : {}) },
      include: { btwTarief: true },
    });
  }

  async update(id: string, input: ProductInput) {
    const huidig = await this.findOne(id);
    await this.controleerUniek(input.barcode, input.interneCode, id);
    const afdelingId = await this.bepaalAfdeling(input);
    // Factor meegestuurd: bewaren en de verkoopprijs daarmee uitrekenen. Niet meegestuurd: ongewijzigd.
    const factor = input.factor !== undefined ? leesFactor(input.factor) : undefined;
    // Factor en aankoopprijs ongewijzigd: de kassaprijs blijft zoals ze is. Ze kan hoger liggen dan
    // aankoopprijs × factor (een kassaprijs zakt nooit vanzelf, bv. na het inlezen van een factuur):
    // een artikel bewaren mag ze dan niet stil verlagen. Enkel een andere factor of aankoopprijs rekent opnieuw.
    const nr = (d: unknown) => (d == null ? null : Number(d));
    const zelfdePrijsbasis = factor != null && nr(huidig.factor) === factor
      && nr(input.inkoopprijs) === nr(huidig.inkoopprijs);
    // Het formulier stond al open toen de prijzen wijzigden. Niets aan de prijzen veranderd in het
    // formulier: de prijzen van nu blijven staan. Wel iets veranderd: eerst de prijzen van nu tonen.
    const basis = input.prijsbasis;
    const verouderd = !!basis && (nr(basis.inkoopprijs) !== nr(huidig.inkoopprijs) || nr(basis.verkoopprijs) !== nr(huidig.verkoopprijs) || nr(basis.factor) !== nr(huidig.factor));
    if (basis && verouderd && (nr(input.inkoopprijs) !== nr(basis.inkoopprijs) || nr(input.verkoopprijs) !== nr(basis.verkoopprijs) || (factor !== undefined && factor !== nr(basis.factor)))) {
      const euro = (d: unknown) => (d == null ? 'geen' : `€ ${Number(d).toFixed(2).replace('.', ',')}`);
      throw new ConflictException({
        code: 'PRIJS_GEWIJZIGD',
        message: `De prijzen van dit artikel zijn intussen gewijzigd: aankoopprijs ${euro(huidig.inkoopprijs)}, factor ${huidig.factor != null ? String(Number(huidig.factor)).replace('.', ',') : 'geen'}, kassaprijs ${euro(huidig.verkoopprijs)}. Er is nog niets bewaard. Kijk de prijzen na en bewaar opnieuw.`,
      });
    }
    return this.prisma.product.update({
      where: { id },
      data: {
        naam: input.naam,
        omschrijving: this.omschrijving(input.omschrijving),
        barcode: input.barcode?.trim() || null,
        // Niet meegestuurd = ongewijzigd: het productformulier kent deze velden niet, en de
        // kassaknoppen (DIV6, CADEAU, PRIJSKG…) hangen aan de interne code.
        ...(input.interneCode !== undefined ? { interneCode: input.interneCode || null } : {}),
        ...(verouderd ? {} : {
          verkoopprijs: new Prisma.Decimal(zelfdePrijsbasis ? Number(huidig.verkoopprijs) : factor !== undefined ? verkoopMetFactor(input, factor) : Number(input.verkoopprijs)),
          ...(factor !== undefined ? { factor: factor != null ? new Prisma.Decimal(factor) : null } : {}),
          inkoopprijs: input.inkoopprijs != null ? new Prisma.Decimal(input.inkoopprijs) : null,
        }),
        isAlcohol: input.isAlcohol ?? false,
        eenheid: input.eenheid ?? Eenheid.STUK,
        ...(input.allergenen !== undefined ? { allergenen: input.allergenen || null } : {}),
        webshopZichtbaar: input.webshopZichtbaar ?? false,
        fotoUrl: input.fotoUrl ?? null,
        btwTariefId: input.btwTariefId,
        afdelingId,
        categorieId: input.categorieId || null,
        leverancierId: input.leverancierId || null,
        // Een statiegeldsoort kan zelf geen statiegeld dragen; niet meegestuurd = ongewijzigd.
        ...(input.statiegeldProductId !== undefined ? { statiegeldProductId: input.statiegeldProductId && input.statiegeldProductId !== id ? input.statiegeldProductId : null } : {}),
        ...(typeof input.thtNodig === 'boolean' ? { thtNodig: input.thtNodig } : {}),
        ...(input.maaltijdcheque !== undefined ? { maaltijdcheque: typeof input.maaltijdcheque === 'boolean' ? input.maaltijdcheque : null } : {}),
      },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true },
    });
  }

  // Aan de kassa: een onbekende streepjescode aan een bestaand artikel koppelen (de echte code van
  // het product, in plaats van een eigen winkelcode). Een eigen winkelcode (20…) of geen code wordt
  // zo vervangen; een andere echte code enkel als dat uitdrukkelijk gevraagd wordt (vervang).
  async zetBarcode(id: string, barcode: unknown, vervang: unknown) {
    const code = String(barcode ?? '').replace(/\s+/g, '');
    if (!/^[0-9A-Za-z-]{4,64}$/.test(code)) throw new BadRequestException('Ongeldige streepjescode.');
    const p = await this.prisma.product.findUnique({ where: { id }, select: { id: true, naam: true, barcode: true, actief: true, vrijePrijs: true, isStatiegeld: true, eenheid: true } });
    if (!p || !p.actief) throw new NotFoundException('Artikel niet gevonden.');
    if (p.vrijePrijs || p.isStatiegeld) throw new BadRequestException('Aan dit artikel koppel je geen streepjescode.');
    // Een weegartikel wordt gewogen (of via een weegetiket gescand): een vaste streepjescode zou
    // bij elke scan 1 kg aanrekenen.
    if (p.eenheid === 'KG') throw new BadRequestException(`${p.naam} is een weegartikel: dat koppel je niet aan een vaste streepjescode.`);
    if (p.barcode === code) return this.findOne(id);
    await this.controleerUniek(code, null, id);
    const eigenCode = !p.barcode || /^20\d{11}$/.test(p.barcode);
    if (!eigenCode && vervang !== true) {
      throw new ConflictException({ code: 'BARCODE_VERVANGEN', huidig: p.barcode, message: `${p.naam} heeft al streepjescode ${p.barcode}. Vervangen door ${code}?` });
    }
    return this.prisma.product.update({
      where: { id },
      data: { barcode: code },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true },
    });
  }

  // Allergenen snel invullen vanuit het webshop-assortiment.
  async setAllergenen(id: string, allergenen: string | null) {
    await this.findOne(id);
    return this.prisma.product.update({
      where: { id },
      data: { allergenen: String(allergenen ?? '').trim().slice(0, 500) || null },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true },
    });
  }

  // Snelle schakelaar voor het webshop-assortiment (dagelijks aan/uit vinken).
  async setWebshop(id: string, zichtbaar: boolean) {
    await this.findOne(id);
    return this.prisma.product.update({
      where: { id },
      data: { webshopZichtbaar: !!zichtbaar },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true },
    });
  }

  // Snel de categorie (en daarmee de afdeling) van een product wijzigen vanuit de lijst.
  async zetCategorie(id: string, categorieId: string | null) {
    await this.findOne(id);
    let afdelingId: string | null | undefined = undefined;
    if (categorieId) {
      const c = await this.prisma.categorie.findUnique({ where: { id: categorieId }, select: { afdelingId: true } });
      if (!c) throw new NotFoundException('Categorie niet gevonden.');
      afdelingId = c.afdelingId;
    }
    return this.prisma.product.update({
      where: { id },
      data: { categorieId: categorieId || null, ...(afdelingId !== undefined ? { afdelingId } : {}) },
      include: { btwTarief: true, afdeling: true, categorie: true, leverancier: true, voorraad: true },
    });
  }

  // Product verwijderen (alle medewerkers). Zit het product al in verkopen,
  // bestellingen, verplaatsingen of de voorraadgeschiedenis (ontvangsten, correcties), dan
  // wordt het enkel gedeactiveerd (verdwijnt uit kassa, beheer en webshop) zodat oude
  // tickets, rapporten en de voorraadgeschiedenis blijven kloppen.
  async verwijder(id: string) {
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: { _count: { select: { verkoopLijnen: true, importLijnen: true, verplaatsingen: true, ontvangsten: true, correcties: true } } },
    });
    if (!p) throw new NotFoundException('Product niet gevonden.');
    const inGebruik = p._count.verkoopLijnen + p._count.importLijnen + p._count.verplaatsingen + p._count.ontvangsten + p._count.correcties;
    if (inGebruik === 0) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.voorraad.deleteMany({ where: { productId: id } });
          await tx.prijslijstItem.deleteMany({ where: { productId: id } });
          await tx.product.delete({ where: { id } });
        });
        return { ok: true, verwijderd: true, naam: p.naam, melding: `"${p.naam}" is definitief verwijderd.` };
      } catch {
        // Onverwachte koppeling: veilig terugvallen op deactiveren.
      }
    }
    await this.prisma.product.update({ where: { id }, data: { actief: false, webshopZichtbaar: false } });
    return { ok: true, verwijderd: false, naam: p.naam, melding: `"${p.naam}" is uit de kassa en de webshop gehaald (gedeactiveerd, omdat het in eerdere verkopen of de voorraadgeschiedenis voorkomt).` };
  }

  // Bepaalt de afdeling van een product: expliciet gekozen, anders afgeleid uit
  // de categorie (zodat een product altijd onder de juiste sectie-tegel valt).
  private async bepaalAfdeling(input: ProductInput, db: Db = this.prisma): Promise<string | null> {
    if (input.afdelingId) return input.afdelingId;
    if (input.categorieId) {
      const c = await db.categorie.findUnique({
        where: { id: input.categorieId },
        select: { afdelingId: true },
      });
      return c?.afdelingId ?? null;
    }
    return null;
  }

  // Barcode en interne code moeten uniek zijn (behalve op het product zelf). Hoort de barcode nog bij
  // een verwijderd (niet-actief) artikel, dan komt ze daar vrij: het echte product heeft ze nodig.
  private async controleerUniek(
    barcode?: string | null,
    interneCode?: string | null,
    eigenId?: string | null,
    db: Db = this.prisma,
  ) {
    let vrijTeMaken: string | null = null;
    if (barcode?.trim()) {
      const b = await db.product.findUnique({ where: { barcode: barcode.trim() } });
      if (b && b.id !== eigenId && b.actief) throw new BadRequestException(`Barcode ${barcode} is al in gebruik.`);
      if (b && b.id !== eigenId) vrijTeMaken = b.id;
    }
    if (interneCode?.trim()) {
      const c = await db.product.findUnique({ where: { interneCode: interneCode.trim() } });
      if (c && c.id !== eigenId) throw new BadRequestException(`Interne code ${interneCode} is al in gebruik.`);
    }
    if (vrijTeMaken) await db.product.update({ where: { id: vrijTeMaken }, data: { barcode: null } });
  }
}
