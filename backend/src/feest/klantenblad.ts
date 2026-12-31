// Klantenblad: per bestelling een blad voor de klant, met tips om thuis op te warmen en te dresseren
// en een dankjewel van het team. Een beheerder past de teksten aan (tabblad Klantenblad). Tot er iets
// bewaard is, stelt de kassa de teksten hieronder voor: de chef kijkt de tijden en temperaturen na.
// Op het blad komt enkel wat bewaard is.

// Hoe een artikelnaam opgezocht wordt: zonder verschil in hoofdletters of spaties.
export const naamSleutel = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

export const STANDAARD_DANKWOORD = `Beste {naam},

Van harte bedankt om je feestmaal bij ons te bestellen! We hebben alles met veel zorg en liefde voor je klaargemaakt, en we vinden het fijn dat we zo een plaatsje aan jouw feesttafel krijgen.

We wensen je smakelijke en gezellige feestdagen, en alvast een gezond en gelukkig nieuwjaar.

Met warme groeten,
Het team van Bleuet en Marché`;

export const STANDAARD_ALGEMEEN = `Zet alles meteen na het afhalen in de koelkast en haal het er pas uit als je begint.
Warme gerechten warm je op tot ze overal goed heet zijn (minstens 75 °C in de kern). Warm alles maar één keer op.
Verwarm de oven op tijd voor. Elke oven is anders: kijk tussendoor even.`;

const BOUILLABAISSE = 'Warm de soep op in een ruime kookpot op een matig vuur tot ze goed heet is, maar laat ze niet hard koken. Leg de vis en de schaal- en schelpdieren er de laatste 5 minuten in, zo blijven ze mals. Rooster het brood kort in de oven en serveer met de rouille.';
const PLATEAU = 'Houd het plateau koel tot vlak voor het serveren en eet alles op de dag van afhalen. Haal het 10 minuten voor het opdienen uit de koelkast en zet de dressing van limoen en appel en de cocktail pil pil ernaast.';
const KROKETJES = 'Bak de kroketjes 3 tot 4 minuten goudbruin in de friteuse op 175 °C, of ongeveer 12 minuten in een voorverwarmde oven op 200 °C. Laat ze even uitlekken op keukenpapier.';
const KOUD = 'Koud serveren: haal het hapje 10 minuten voor het serveren uit de koelkast.';
const UIT_KOELKAST = 'Koud serveren, recht uit de koelkast.';

// Voorstellen per feestartikel (de namen zoals ze in de kassa staan).
const TIPS: [string, string][] = [
  ['Feestmenu', `KOUD · FROID
Carpaccio van coquille: haal hem 10 minuten voor het serveren uit de koelkast. Schik de coquilles op een koud bord, leg de ingelegde venkel en toefjes bergamotcrème erop, sprenkel de vinaigrette erover en werk af met hazelnoot en kervel.

WARM · CHAUD
Grote ravioli van langoustine: leg de ravioli in een ovenschaal met een scheutje bisque, dek af met aluminiumfolie en warm 10 tot 12 minuten op in een voorverwarmde oven op 160 °C. Warm intussen de fondue van prei en venkel en de rest van de bisque elk apart op in een pannetje (de bisque niet laten koken). Schep de fondue in een warm diep bord, leg de ravioli erop en giet de bisque errond.

HOOFDGERECHT · PLAT
Ballotine van parelhoen: zet de aardappelgratin onafgedekt ongeveer 25 minuten in een voorverwarmde oven op 170 °C. Leg de ballotine en de wortel in een ovenschaal met een scheutje jus, dek af met aluminiumfolie en zet ze tegelijk met de gratin in de oven, ongeveer 25 tot 30 minuten, tot de ballotine ook in het midden goed warm is. Warm de knolseldercrème en de jus apart op in een pannetje. Snijd de ballotine in plakken en schik alles op een warm bord, met de jus errond.

DESSERT
Tartelette van kers: haal ze 15 minuten voor het serveren uit de koelkast en serveer met de lichte vanillecrème.`],
  ['Feestmenu Supplement Halve Kreeft', 'Leg de halve kreeft met de snijkant naar boven op een ovenplaat, dek af met aluminiumfolie en warm 6 tot 8 minuten op in een voorverwarmde oven op 180 °C. Warm het sausje van appelsien en saffraan zachtjes op in een pannetje (niet laten koken) en lepel het over de kreeft.'],
  ['Feestmenu Supplement Kaasplank', 'Haal de kaas een half uur voor het serveren uit de koelkast (laat de folie erop): zo komen de smaken het best tot hun recht.'],
  ['Feestmenu Supplement Kindermenu', `Kroketjes: bak ze 3 tot 4 minuten goudbruin in de friteuse op 175 °C, of ongeveer 12 minuten in een voorverwarmde oven op 200 °C.
Balletjes in tomatensaus en puree: warm de balletjes in de saus en de puree elk apart op, afgedekt in een pannetje op een zacht vuur of in de microgolfoven, en roer af en toe.
Chocolademousse: koud serveren, recht uit de koelkast.`],
  ['Fine-champagnesaus', 'Warm de saus al roerend op in een pannetje op een zacht vuur. Laat ze niet koken.'],
  ['Gegaarde kerstkalkoenrollade', 'De rollade is al gegaard. Leg ze in een ovenschaal met een bodempje water of jus, dek af met aluminiumfolie en warm ze op in een voorverwarmde oven op 160 °C: reken ongeveer 1 uur per kilo (minstens 40 minuten), tot ze ook in het midden goed warm is. Laat 5 minuten rusten en snijd in plakken.'],
  ['Kerstkalkoen met feestelijke vulling', `De kalkoen is niet gegaard. Haal hem een uur voor het bakken uit de koelkast en verwarm de oven voor op 170 °C.
Bak de kalkoen ongeveer 40 minuten per kilo en bedruip hem om het half uur met het braadvocht. Wordt de huid te bruin, dek dan af met aluminiumfolie.
De kalkoen is gaar als de kern van de dij en van de vulling minstens 75 °C is. Laat hem 15 minuten rusten onder aluminiumfolie voor je hem aansnijdt.`],
  ['Kerstkalkoenrollade, opgevuld met feestelijke vulling', `De rollade is niet gegaard. Haal ze een half uur voor het bakken uit de koelkast en verwarm de oven voor op 170 °C.
Bak de rollade ongeveer 1 uur per kilo (minstens 1 uur) en bedruip ze af en toe met het braadvocht.
Ze is gaar als de kern, ook die van de vulling, minstens 75 °C is: meet met een vleesthermometer in het midden. Laat 10 minuten rusten onder aluminiumfolie en snijd in plakken.`],
  ['Gegrilde wintergroenten', 'Warm de groenten afgedekt ongeveer 15 minuten op in een voorverwarmde oven op 180 °C.'],
  ['Gekarameliseerd witloof', 'Leg het witloof in een ovenschaal, dek af met aluminiumfolie en warm ongeveer 15 minuten op in een voorverwarmde oven op 180 °C.'],
  ['Gevulde aardappel', 'Warm de aardappel ongeveer 20 minuten op in een voorverwarmde oven op 180 °C, tot hij helemaal warm is.'],
  ['Huisgemaakte kroketjes', KROKETJES],
  ['Millefeuille van aardappel', 'Warm de millefeuille afgedekt ongeveer 25 minuten op in een voorverwarmde oven op 170 °C. Haal de folie de laatste 5 minuten weg voor een krokant korstje.'],
  ['Peertjes in porto- en calvadossaus', 'Warm de peertjes met de saus zachtjes op in een pannetje, of afgedekt in de oven: ongeveer 15 minuten op 160 °C.'],
  ['Kreeftensoep', 'Giet de soep in een kookpot en warm ze ongeveer 10 minuten op een zacht vuur op, al roerend. Laat ze niet koken.'],
  ['Bouillabaisse', BOUILLABAISSE],
  ['Bouillabaise met 1/2 kreeft', `${BOUILLABAISSE} Leg de halve kreeft de laatste 3 minuten mee in de soep.`],
  ['Mosselen uit de oven', 'Zet de mosselen ongeveer 12 minuten in een voorverwarmde oven op 200 °C, tot de kruidenboter borrelt en het broodkruim krokant is. Warm het stokbrood de laatste 5 minuten mee op.'],
  ['Oester Hoge Kraaier (reeds geopend)', 'Bewaar de oesters plat in de koelkast en eet ze dezelfde dag. Serveer ze goed koud, op ijs of grof zout, met de mignonette van sjalot.'],
  ['Oester Hoge Kraaier (zelf te openen)', 'Bewaar de oesters met de bolle kant naar onder in de koelkast, afgedekt met een vochtige doek. Open ze vlak voor het serveren met een oestermes en houd de oester vast in een keukenhanddoek om je hand te beschermen. Serveer op ijs of grof zout met de mignonette van sjalot. Een oester die openstaat en niet sluit als je erop tikt, eet je niet.'],
  ['Plateau de la mer met 1/2 kreeft', PLATEAU],
  ['Plateau de la mer zonder kreeft', PLATEAU],
  ['Raclette', 'Haal de kaas en de charcuterie een half uur voor het eten uit de koelkast. Kook de krielaardappelen in de schil gaar (ongeveer 20 minuten) en houd ze warm onder een deksel of een handdoek. Zet het raclettetoestel 10 minuten op voorhand aan. Zilveruitjes en cornichons serveer je koud.'],
  ['Raclette Supplement Extra Kaas', 'Haal de kaas een half uur voor het eten uit de koelkast.'],
  ['Kaasplank', 'Haal de kaasplank een half uur tot een uur voor het serveren uit de koelkast (laat de folie erop): zo komen de smaken het best tot hun recht.'],
  ['Apéropakket', 'Bewaar het pakket in de koelkast en haal het een kwartiertje voor de apero eruit.'],
  ['Dessertpakket', 'Bewaar de desserts in de koelkast en haal ze 10 minuten voor het serveren eruit.'],
  ['Soezen doos', 'Bewaar de soezen in de koelkast en eet ze dezelfde dag: dan zijn ze op hun best.'],
  ['Tapas', 'Bewaar alles in de koelkast. Haal de koude tapas een kwartiertje voor het serveren eruit. Warme tapas warm je afgedekt ongeveer 10 minuten op in een voorverwarmde oven op 180 °C.'],
  ['Amuse: Aardpeercrème, koffiegelei, hazelnoot, comté hapje', KOUD],
  ['Amuse: Bisque van noordzeekrab met armagnac', 'Warm de bisque al roerend op in een pannetje op een zacht vuur (niet laten koken) en serveer in een kopje of glaasje.'],
  ['Amuse: Camembert au four, honing, tijm, walnoot', 'Bak de camembert ongeveer 15 minuten in een voorverwarmde oven op 180 °C, tot hij zacht en smeuïg is. Werk af met de honing, tijm en walnoot en serveer meteen.'],
  ['Amuse: Carpaccio van ree, rode biet, jeneverbes', 'Koud serveren: haal de carpaccio 10 minuten voor het serveren uit de koelkast.'],
  ['Amuse: Gegratineerde oester, prei, champagne', 'Zet de oesters 5 tot 6 minuten in een voorverwarmde oven op 220 °C (of onder de grill), tot ze goudbruin zijn. Meteen serveren.'],
  ['Amuse: Gepekelde kwarteleitjes (3), truffelzout', 'Koud serveren. Bestrooi de eitjes vlak voor het serveren met het truffelzout.'],
  ['Amuse: Gevuld aardappeltje met Casanu, bieslook', 'Warm de aardappeltjes ongeveer 10 minuten op in een voorverwarmde oven op 180 °C en werk af met de bieslook.'],
  ['Amuse: Gevulde dadel met Rovethym', 'Haal de dadels een kwartiertje voor het serveren uit de koelkast.'],
  ['Amuse: Gravlax van zalm, sinaasappel, dillemayonaise', UIT_KOELKAST],
  ['Amuse: Huisgerookte eendenborst, peer, knolselder', KOUD],
  ['Amuse: Pâté en croûte, cornichon, mosterd', 'Haal de pâté en croûte een kwartiertje voor het serveren uit de koelkast.'],
  ['Amuse: Pompoencrémeux, duindoorn, boekweit', UIT_KOELKAST],
  ['Amuse: Rillette van gerookte forel, komkommer', UIT_KOELKAST],
  ['Amuse: Royale van boschampignons, kastanje, spekroom', 'Warm de royale ongeveer 10 minuten op in een voorverwarmde oven op 150 °C, in een ovenschaal met een bodempje heet water. Schep de spekroom erop vlak voor het serveren.'],
  ['Amuse: Terrine van eendenlever, kweepeer, brioche', 'Haal de terrine 10 minuten voor het serveren uit de koelkast. Rooster de brioche kort en serveer met de kweepeer.'],
];
export const STANDAARD_TIPS: ReadonlyMap<string, string> = new Map(TIPS.map(([naam, tip]) => [naamSleutel(naam), tip]));

// Tekst van een vak: regels blijven, zonder stuurtekens en zonder spaties aan het einde van een regel.
export function vakTekst(w: unknown): string {
  return String(w ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}
