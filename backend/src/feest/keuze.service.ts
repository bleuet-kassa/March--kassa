import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FeestService, VOL, type Vol, type Wie } from './feest.service';
import { dagLang, inhoudVan, isDatum, plusDagen, plusMinuten, TIJD, uurTekst, vandaag } from './regels';

// Openbaar: de klant kiest zelf een vrij afhaalmoment via de persoonlijke link uit de mail.
// Wie de link heeft, ziet enkel deze ene bestelling. Contactgegevens, allergieën en hoe druk het
// is, gaan nooit mee naar buiten.
const KLANT: Wie = { naam: 'Klant', rol: null };
const CODE = /^[A-Za-z0-9_-]{20,40}$/;
const NA_AFHALING = 14; // zoveel dagen na de afhaling werkt de link niet meer

@Injectable()
export class KeuzeService {
  constructor(private prisma: PrismaService, private feest: FeestService) {}

  private async zoek(code: string): Promise<Vol> {
    const b = CODE.test(String(code)) ? await this.prisma.feestbestelling.findUnique({ where: { keuzeCode: code }, include: VOL }) : null;
    if (!b || (b.afhaalDag && b.afhaalDag < plusDagen(vandaag(), -NA_AFHALING))) throw new NotFoundException('Deze link werkt niet (meer).');
    return b;
  }

  async toon(code: string) {
    const b = await this.zoek(code);
    const inst = await this.feest.instellingen();
    const zaak = { naam: inst.naam, adres: inst.adres, plaats: inst.plaats, telefoon: inst.telefoon };
    if (b.status === 'GEANNULEERD') return { zaak, nummer: b.nummer, stand: 'GEANNULEERD' as const };
    const buiten = this.feest.naarBuiten(b, await this.feest.ticketsVan(b.betalingen.map((p) => p.verkoopId)));
    const basis = {
      zaak, nummer: b.nummer, naam: b.naam, personen: b.personen, saldo: buiten.saldo, geschat: buiten.geschat, overschrijven: !!b.betaalGevraagdOp, // kreeg een betaalverzoek
      lijnen: buiten.lijnen.map((l) => ({ naam: l.naam, aantal: l.aantal, eenheid: l.eenheid, geschat: l.geschat })),
    };
    if (b.afhaalDag && b.afhaalTijd) {
      const [d] = await this.feest.dagen(b.afhaalDag, 1);
      return { ...basis, stand: 'GEKOZEN' as const, moment: { dag: b.afhaalDag, van: b.afhaalTijd, tot: plusMinuten(b.afhaalTijd, d.slotMinuten) } };
    }
    if (b.status === 'AFGEHAALD') return { ...basis, stand: 'AFGEHAALD' as const };
    return { ...basis, stand: 'KIEZEN' as const, vasteDag: b.afhaalDag, dagen: await this.feest.vrijeMomenten(b.afhaalDag) };
  }

  async kies(code: string, input: any) {
    const b = await this.zoek(code);
    const dag = input?.dag, tijd = input?.tijd;
    const vol = () => new ConflictException('Dat uur is net volzet. Kies een ander uur.');
    if (!isDatum(dag) || !TIJD.test(String(tijd)) || (b.afhaalDag && b.afhaalDag !== dag)) throw new ConflictException('Dat moment kan je niet kiezen. Kies een ander uur.');
    if (b.afhaalDag === dag && b.afhaalTijd === tijd) return this.toon(code); // dubbele tik
    if (b.afhaalTijd || ['GEANNULEERD', 'AFGEHAALD'].includes(b.status)) return this.toon(code); // toont wat nu geldt
    // Dezelfde regels als de lijst die de klant zag; het slot zelf telt hieronder nog eens, vergrendeld.
    if (!(await this.feest.vrijeMomenten(b.afhaalDag)).some((d) => d.iso === dag && d.uren.some((u) => u.tijd === tijd))) throw vol();
    await this.prisma.$transaction(async (tx) => {
      try { await this.feest.controleerSlot(tx, b.id, dag, tijd, false, KLANT); }
      catch (e) { if (e instanceof ConflictException) throw vol(); throw e; } // de uitleg voor het personeel is niets voor de klant
      // versie: wijzigde de winkel de bestelling intussen, dan kiest de klant opnieuw met de juiste gegevens.
      const r = await tx.feestbestelling.updateMany({
        where: { id: b.id, versie: b.versie, afhaalTijd: null, status: { notIn: ['GEANNULEERD', 'AFGEHAALD'] } },
        data: { afhaalDag: dag, afhaalTijd: tijd, bevestigdOp: new Date(), bevestigdVia: 'KLANT', bevestigdInhoud: inhoudVan({ ...b, afhaalDag: dag, afhaalTijd: tijd }), mailFout: null, versie: { increment: 1 }, gewijzigdDoor: KLANT.naam },
      });
      if (!r.count) {
        const nu = await tx.feestbestelling.findUnique({ where: { id: b.id }, select: { afhaalDag: true, afhaalTijd: true } });
        if (nu?.afhaalDag === dag && nu?.afhaalTijd === tijd) return; // twee keer getikt: de eerste is al bewaard
        throw new ConflictException('Je bestelling is net aangepast. Kijk ze na en kies opnieuw.');
      }
      await tx.feestbestelling.updateMany({ where: { id: b.id, status: 'NIEUW' }, data: { status: 'BEVESTIGD' } });
      await this.feest.schrijf(tx, b.id, KLANT, `Koos zelf ${dagLang(dag)} om ${uurTekst(String(tijd))} uur via de link`);
    });
    return this.toon(code);
  }
}
