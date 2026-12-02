import { extractVisualOrderedPdfText } from '@/lib/pdf-extractor';
import { google } from '@/lib/google';
import { generateText } from 'ai';
import { calculateZupRok, type ZupRokResult } from '@/lib/rok-kalkulator';
import { parseCroatianDate, type UpravniSpor } from '@/lib/upravni-sporovi';
import type { PovezanoDrugostupanjskoRjesenje } from '@/lib/spor-zup-matcher';
import {
  extractAllCaseNumbersFromText,
  normalizePoslovniBroj,
  type OfficialSporStats,
  type SporIshodBucket,
} from '@/lib/spor-matcher';

export type CourtPacketType = 'nova_tuzba' | 'presuda' | 'zalba_vus' | 'podnesak_poziv';

export type PresudaIshodKategorija =
  | 'odbijeno'
  | 'odbaceno'
  | 'obustavljeno'
  | 'ponisteno_ii'
  | 'ponisteno_i_i_ii'
  | 'nalog_donosenje'
  | 'djelomicno'
  | 'vus_potvrdjeno'
  | 'vus_preinaceno'
  | 'ostalo';

export interface ExtractedPresudaData {
  ishodKategorija: PresudaIshodKategorija;
  ishodBucket: SporIshodBucket;
  presudaTekst: string; // Kanonski sažetak za stupac Presuda (npr. "Odbijena tužba", "Poništeno II. rješenje")
  datumPresude?: string; // DD.MM.YYYY. (datum donošenja presude na sudu)
  datumZapPresude: string; // DD.MM.YYYY. (datum preuzimanja u e-Komunikaciji)
  imaTroskova: boolean; // true ISKLJUČIVO ako je sud naložio Ministarstvu naknadu troškova
  troskoviIznos?: string; // npr. "1.250,00 EUR"
  troskoviRokDana?: number | null;
  troskoviNapomena: string; // npr. "Nema troškova (odbijen zahtjev tužitelja)" ili "1.250,00 EUR - rok 15 dana"
  obvezaDonosenjaAkta: boolean; // true ako Ministarstvo mora donijeti novo II. rješenje
  rokZaAktDana?: number | null;
  aktUpIiPoPresudiPredlog?: string; // npr. "rok 30.1.2027."
  ponistenoPrvoIDrugo: boolean;
  jeVusrh: boolean;
  visokiUpravniSudTekst?: string;
  zalbaPresudaTekst?: string;
  izreka: string;
  pravniLijekRok?: string;
  sudac?: string;
}

export interface ExtractedZalbaData {
  zalitelj: 'tuzitelj' | 'tuzenik' | 'zainteresirana_osoba' | 'nepoznato';
  zaliteljOpis: string;
  datumZaprimanjaZalbe: string; // DD.MM.YYYY.
  datumZalbe?: string; // DD.MM.YYYY.
  traziOdgovorNaZalbu: boolean;
  rokOdgovorDana?: number | null; // npr. 15 dana
  rokOdgovorDatum?: string; // DD.MM.YYYY.
  vusPoslovniBroj?: string; // npr. "Usž-1234/2026"
  zalbaPresudaTekst: string; // Kanonski zapis za stupac Žalba
  visokiUpravniSudTekst: string; // Kanonski zapis za stupac VUSRH
  zalbeniRazlozi?: string;
}

export interface ExtractedCourtCase {
  tipPaketa: CourtPacketType;
  sud: string;
  poslovniBroj: string;
  puniPoslovniBrojAkta?: string;
  sekundarniPoslovniBrojevi?: string[];
  tuzitelj: string;
  oib?: string;
  opunomocenik?: string;
  vrstaSpora: 'Šutnja uprave' | 'Pobijanje rješenja' | 'Upravni spor';
  predmet: string;
  pobijaniAkt?: string;
  prvostupanjskiAkt?: string;
  datumPreuzimanja: string; // YYYY-MM-DD
  datumPreuzimanjaFormat: string; // DD.MM.YYYY.
  rokDana: number;
  rokKalkulacija: ZupRokResult | null;
  rokDospijeca: string; // YYYY-MM-DD
  rokDospijecaFormat: string; // DD.MM.YYYY.
  rjesavateljPreporuka?: string;
  sazetak: string;
  autoBiljeska?: string;
  presudaPodaci?: ExtractedPresudaData;
  zalbaPodaci?: ExtractedZalbaData;
  povezaniPredmet?: (PovezanoDrugostupanjskoRjesenje & { id: string }) | null;
  matchedSpor?: UpravniSpor | null;
  matchInfo?: {
    confidence: 'visoka' | 'srednja' | 'niska';
    reason: string;
    reasonLabel: string;
  } | null;
  candidateSporovi?: Array<{
    spor: UpravniSpor;
    score: number;
    confidence: 'visoka' | 'srednja' | 'niska';
    reasonLabel: string;
  }>;
  rjesavateljStats?: OfficialSporStats | null;
  izvorMapa?: string;
  detektiraneDatoteke: {
    potvrda?: string;
    presuda?: string;
    dopisNalog?: string;
    tuzba?: string;
    zalba?: string;
    poziv?: string;
    ostalo: string[];
  };
}

interface FileInput {
  name: string;
  buffer: Buffer;
}

type FileRole = 'potvrda' | 'presuda' | 'nalog' | 'tuzba' | 'zalba' | 'poziv' | 'ostalo';

function formatHrDate(d: Date): string {
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}.`;
}

function addDaysToDate(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 24 * 60 * 60 * 1000);
}

function extractIzrekaSection(text: string): string {
  if (!text) return '';
  const startMatch = text.match(/(?:p\s*r\s*e\s*s\s*u\s*d\s*i\s*(?:o|l\s*a)\s+j\s*e|r\s*i\s*j\s*e\s*[šs]\s*i\s*(?:o|l\s*a)\s+j\s*e)/i);
  const startIdx = startMatch && startMatch.index !== undefined ? startMatch.index + startMatch[0].length : 0;
  const afterStart = text.slice(startIdx);
  const endMatch = afterStart.match(/\bObrazlo[žz]enje\b/i);
  const rawIzreka =
    endMatch && endMatch.index !== undefined ? afterStart.slice(0, endMatch.index) : afterStart.slice(0, 1800);
  return rawIzreka.replace(/\s+/g, ' ').trim();
}

function classifyIshodBucketFromCategory(cat: PresudaIshodKategorija): SporIshodBucket {
  switch (cat) {
    case 'odbijeno':
    case 'odbaceno':
    case 'vus_potvrdjeno':
      return 'odbijeno';
    case 'obustavljeno':
      return 'obustavljeno';
    case 'ponisteno_ii':
    case 'ponisteno_i_i_ii':
    case 'nalog_donosenje':
    case 'djelomicno':
    case 'vus_preinaceno':
      return 'uvazeno';
    default:
      return 'ostalo';
  }
}

function detectFileRole(fileName: string, text: string): FileRole {
  const nameLower = fileName.toLowerCase();
  const sample = text.slice(0, 4500);
  const sampleLower = sample.toLowerCase();
  const compactSample = sampleLower.replace(/\s+/g, ' ');
  const squeezedLetters = sampleLower.replace(/\s+/g, '');

  // 1. Potvrda o preuzimanju / primitku pošiljke
  if (
    nameLower.includes('potvrda') ||
    compactSample.includes('potvrda o preuzimanju') ||
    compactSample.includes('potvrda o nepreuzimanju') ||
    compactSample.includes('potvrda primitka') ||
    compactSample.includes('potvrda uručenja') ||
    compactSample.includes('smatra da je dostava izvršena') ||
    compactSample.includes('preuzeo navedena pismena')
  ) {
    return 'potvrda';
  }

  // 2. Žalba na presudu / odgovor na žalbu / dostava žalbe (MORA biti prije provjere riječi "presud" u nazivu datoteke, jer "Žalba protiv presude.pdf" sadrži "presud"!)
  const hasPresudaHeader =
    squeezedLetters.includes('uimerepublikehrvatske') ||
    /p\s+r\s+e\s+s\s+u\s+d\s+a/i.test(sample) ||
    /p\s*r\s*e\s*s\s*u\s*d\s*i\s*(?:o|l\s*a)\s+j\s*e/i.test(sample);
  const hasDispositiveRuling =
    /odbija\s+se\s+tu[žz]beni\s+zahtjev|usvaja\s+se\s+tu[žz]beni\s+zahtjev|poni[šs]tava\s+se\s+rje[šs]enje|obustavlja\s+se\s+(?:upravni\s+spor|postupak)|odbacuje\s+se\s+tu[žz]ba|odbija\s+se\s+[žz]alba\s+i\s+potvr[đd]uje\s+presuda|uva[žz]ava\s+se\s+[žz]alba/i.test(
      compactSample
    );

  const isAppealFileByName = nameLower.includes('žalb') || nameLower.includes('zalb');
  const isAppealFileByText =
    !hasPresudaHeader &&
    (compactSample.includes('žalba protiv presude') ||
      compactSample.includes('zalba protiv presude') ||
      compactSample.includes('žalba na presudu') ||
      compactSample.includes('zalba na presudu') ||
      compactSample.includes('žalba tužitelja') ||
      compactSample.includes('zalba tuzitelja') ||
      compactSample.includes('žalba tuženika') ||
      compactSample.includes('odgovor na žalbu') ||
      compactSample.includes('odgovor na zalbu') ||
      /podnosi\s+[žz]albu|izjavljuje\s+[žz]albu|ulo[žz]io\s+[žz]albu|dostavlja\s+se\s+[žz]alba|visokom\s+upravnom\s+sudu\s+republike\s+hrvatske[\s\S]{0,160}[žz]alb/i.test(
        compactSample
      ));

  if ((isAppealFileByName && !hasPresudaHeader) || isAppealFileByText) {
    return 'zalba';
  }

  // 3. Presuda ili meritorno/procesno rješenje kojim se okončava spor (MORA biti prije općenitog 'odluka'/'rješenje'!)
  const hasPresudaKeywordInName =
    /presud|obustav|odbijanj|usvajanj|odbacivanj|poni[šs]t/i.test(nameLower) &&
    !isAppealFileByName;

  if (hasPresudaKeywordInName || hasPresudaHeader || hasDispositiveRuling) {
    return 'presuda';
  }

  // 4. Poziv na ročište / dostava podneska / obveza dostave spisa
  if (
    nameLower.includes('poziv') ||
    nameLower.includes('ročišt') ||
    nameLower.includes('rocist') ||
    compactSample.includes('poziv na ročište') ||
    compactSample.includes('određuje se rasprava')
  ) {
    return 'poziv';
  }

  // 5. Dopis / Nalog suda za odgovor na tužbu
  if (
    nameLower.includes('dopis') ||
    nameLower.includes('rješenje') ||
    nameLower.includes('rjesenje') ||
    nameLower.includes('odluka') ||
    compactSample.includes('tužba s prilozima se dostavlja tuženiku na odgovor') ||
    compactSample.includes('tužba sa svim prilozima se dostavlja na odgovor') ||
    compactSample.includes('poziva se tuženika') ||
    compactSample.includes('poziva se tuženik')
  ) {
    return 'nalog';
  }

  // 6. Tužba
  if (
    nameLower.includes('tužba') ||
    nameLower.includes('tuzba') ||
    compactSample.includes('t u ž b a') ||
    compactSample.includes('tužba')
  ) {
    return 'tuzba';
  }

  return 'ostalo';
}

function deterministicParsePresuda(params: {
  presudaText: string;
  potvrdaText: string;
  presudaFileName: string;
  datumPreuzimanjaObj: Date;
  datumPreuzimanjaFormat: string;
  sud: string;
  puniBroj: string;
  allText: string;
}): ExtractedPresudaData {
  const izreka = extractIzrekaSection(params.presudaText) || params.presudaText.slice(0, 1500).replace(/\s+/g, ' ').trim();
  const izrekaLower = izreka.toLowerCase();
  const fileLower = params.presudaFileName.toLowerCase();
  const headerLower = params.presudaText.slice(0, 1000).toLowerCase();

  const jeVusrh =
    headerLower.includes('visoki upravni sud') ||
    /us[žz]-/i.test(params.puniBroj) ||
    params.sud.toLowerCase().includes('visoki upravni sud');

  // Datum donošenja presude
  let datumPresude: string | undefined;
  const dateFromFileOrPotvrda =
    params.potvrdaText.match(/oznake\s+[^\r\n]*?od\s+(\d{1,2}\.\d{1,2}\.\d{4}\.?)/i) ||
    params.presudaFileName.match(/od\s+(\d{1,2}\.\d{1,2}\.\d{4}\.?)/i) ||
    params.presudaText.slice(0, 2000).match(/dana\s+(\d{1,2}\.\s*[a-žčćđš]+\s*\d{4}\.?)/i);
  if (dateFromFileOrPotvrda) {
    const parsed = parseCroatianDate(dateFromFileOrPotvrda[1]);
    if (parsed) datumPresude = formatHrDate(parsed);
  }

  // Sudac
  let sudac: string | undefined;
  const sudacMatch = params.presudaText
    .slice(0, 1500)
    .match(/po\s+sucu\s+(?:toga\s+suda\s+|ovoga\s+suda\s+)?([A-ZČĆĐŠŽ][a-zčćđšž]+(?:\s+[A-ZČĆĐŠŽ][a-zčćđšž]+){1,3})/i);
  if (sudacMatch) {
    sudac = sudacMatch[1].replace(/\s+/g, ' ').trim();
  }

  // Ishod kategorija i kanonski tekst
  let ishodKategorija: PresudaIshodKategorija = 'ostalo';
  let presudaTekst = 'Presuđeno';
  let ponistenoPrvoIDrugo = false;
  let obvezaDonosenjaAkta = false;
  let rokZaAktDana: number | null = null;
  let visokiUpravniSudTekst: string | undefined;

  if (jeVusrh) {
    if (/odbija\s+se\s+[žz]alba|potvr[đd]uje\s+se\s+presuda/i.test(izrekaLower)) {
      ishodKategorija = 'vus_potvrdjeno';
      presudaTekst = 'Odbijena žalba (VUSRH potvrdio presudu)';
      visokiUpravniSudTekst = `Presuda VUSRH ${params.puniBroj}${datumPresude ? ` od ${datumPresude}` : ''} — odbijena žalba, potvrđena prvostupanjska presuda`;
    } else if (/uva[žz]ava\s+se\s+[žz]alba|preina[čc]uje\s+se|poni[šs]tava\s+se/i.test(izrekaLower)) {
      ishodKategorija = 'vus_preinaceno';
      presudaTekst = 'VUSRH usvojio žalbu / preinačio presudu';
      visokiUpravniSudTekst = `Presuda VUSRH ${params.puniBroj}${datumPresude ? ` od ${datumPresude}` : ''} — uvažena žalba`;
    } else {
      visokiUpravniSudTekst = `Odluka VUSRH ${params.puniBroj}${datumPresude ? ` od ${datumPresude}` : ''}`;
    }
  } else if (
    /obustavlja\s+se\s+(?:upravni\s+spor|postupak)/i.test(izrekaLower) ||
    fileLower.includes('obustav')
  ) {
    ishodKategorija = 'obustavljeno';
    const isPovucena = /povuk|povla[čc]/i.test(izrekaLower);
    presudaTekst = isPovucena ? 'Obustavljen spor (povučena tužba)' : 'Obustavljen spor';
  } else if (/odbacuje\s+se\s+tu[žz]ba/i.test(izrekaLower) || fileLower.includes('odbacivanj')) {
    ishodKategorija = 'odbaceno';
    presudaTekst = 'Odbačena tužba';
  } else if (
    (/odbija\s+se\s+tu[žz]beni\s+zahtjev/i.test(izrekaLower) &&
      !/poni[šs]tava\s+se|usvaja\s+se\s+tu[žz]beni\s+zahtjev|nala[žz]e\s+se\s+tu[žz]eniku\s+da\s+u\s+roku/i.test(
        izrekaLower
      )) ||
    (fileLower.includes('odbijanj') && !/poni[šs]tava\s+se/i.test(izrekaLower))
  ) {
    ishodKategorija = 'odbijeno';
    presudaTekst = 'Odbijena tužba';
  } else if (/nala[žz]e\s+se\s+tu[žz]eniku\s+da\s+(?:u\s+roku\s+od\s+(\d+)\s+dana\s+)?(?:donese|odlu[čc]i)/i.test(izrekaLower)) {
    ishodKategorija = 'nalog_donosenje';
    const rm = izrekaLower.match(/roku\s+od\s+(\d+)\s+dana/i);
    rokZaAktDana = rm ? parseInt(rm[1], 10) : 60;
    obvezaDonosenjaAkta = true;
    presudaTekst = `Naloženo donošenje rješenja u roku od ${rokZaAktDana} dana`;
  } else if (/poni[šs]tava\s+se|usvaja\s+se\s+tu[žz]beni\s+zahtjev/i.test(izrekaLower)) {
    const hasUpIi = /up\/ii-|ministarstv|drugostup/i.test(izrekaLower);
    const hasUpI = /up\/i-|hrvatskih\s+voda|prvostup|grad\s+zagreb/i.test(izrekaLower);
    const hasBothAnnul =
      (hasUpIi && hasUpI && /poni[šs]tava(?:ju)?\s+se/i.test(izrekaLower)) ||
      /poni[šs]tavaju\s+se\s+rje[šs]enja/i.test(izrekaLower);

    if (hasBothAnnul) {
      ishodKategorija = 'ponisteno_i_i_ii';
      ponistenoPrvoIDrugo = true;
      obvezaDonosenjaAkta = false;
      presudaTekst = 'Poništeno I. i II. rješenje';
    } else if (/djelomi[čc]no/i.test(izrekaLower)) {
      ishodKategorija = 'djelomicno';
      obvezaDonosenjaAkta = true;
      rokZaAktDana = 60;
      presudaTekst = 'Djelomično poništeno II. rješenje';
    } else {
      ishodKategorija = 'ponisteno_ii';
      obvezaDonosenjaAkta = true;
      const rm = izrekaLower.match(/roku\s+od\s+(\d+)\s+dana/i);
      rokZaAktDana = rm ? parseInt(rm[1], 10) : 60;
      presudaTekst = 'Poništeno II. rješenje i vraćeno na ponovni postupak';
    }
  }

  // Troškovi — ISKLJUČIVO iz izreke!
  let imaTroskova = false;
  let troskoviIznos: string | undefined;
  let troskoviRokDana: number | null = null;
  let troskoviNapomena = '';

  const costRejected =
    /odbija\s+se\s+zahtjev\s+(?:tu[žz]itelja\s+)?za\s+nad?oknadu\s+tro[šs]kov|odbija\s+se\s+(?:zahtjev\s+tu[žz]itelja\s+za\s+)?tro[šs]k|svaka\s+stranka\s+snosi\s+svoje\s+tro[šs]kov/i.test(
      izrekaLower
    );

  const costOrderedMatch = izreka.match(
    /nala[žz]e\s+se\s+tu[žz]eniku[^.]*?(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:EUR|eur|€|eura|kn|kuna)/i
  );

  if (costOrderedMatch) {
    imaTroskova = true;
    const rawAmt = costOrderedMatch[1];
    const isKn = /\b(?:kn|kuna)\b/i.test(costOrderedMatch[0]);
    troskoviIznos = `${rawAmt} ${isKn ? 'kn' : 'EUR'}`;
    const costRokMatch = izreka.slice(costOrderedMatch.index || 0).match(/roku\s+od\s+(\d+)\s+dana/i);
    troskoviRokDana = costRokMatch ? parseInt(costRokMatch[1], 10) : 60;
    const rokDt = formatHrDate(addDaysToDate(params.datumPreuzimanjaObj, troskoviRokDana));
    troskoviNapomena = `${troskoviIznos} - rok ${rokDt}`;
  } else if (costRejected) {
    imaTroskova = false;
    troskoviNapomena = 'Nema troškova (odbijen zahtjev tužitelja)';
  }

  let aktUpIiPoPresudiPredlog: string | undefined;
  if (obvezaDonosenjaAkta && rokZaAktDana) {
    const rokAktDate = addDaysToDate(params.datumPreuzimanjaObj, rokZaAktDana);
    aktUpIiPoPresudiPredlog = `rok ${formatHrDate(rokAktDate)}`;
  }

  // Pravni lijek (uputa o pravnom lijeku na kraju dokumenta)
  let pravniLijekRok: string | undefined;
  const tailLower = params.presudaText.slice(-2500).toLowerCase();
  if (/protiv\s+ove\s+presude\s+(?:dopu[šs]tena\s+je|mo[žz]e\s+se\s+podnijeti|dozvoljena\s+je)\s+[žz]alba/i.test(tailLower)) {
    const rm = tailLower.match(/roku\s+od\s+(\d+)\s+dana/i);
    pravniLijekRok = `Žalba VUSRH u roku od ${rm ? rm[1] : '15'} dana od dostave presude`;
  } else if (/protiv\s+ove\s+(?:presude|odluke|rje[šs]enja)\s+(?:nije\s+dopu[šs]tena|nije\s+dozvoljena)\s+[žz]alba/i.test(tailLower)) {
    pravniLijekRok = 'Žalba nije dopuštena (pravomoćno)';
  }

  return {
    ishodKategorija,
    ishodBucket: classifyIshodBucketFromCategory(ishodKategorija),
    presudaTekst,
    datumPresude,
    datumZapPresude: params.datumPreuzimanjaFormat,
    imaTroskova,
    troskoviIznos,
    troskoviRokDana,
    troskoviNapomena,
    obvezaDonosenjaAkta,
    rokZaAktDana,
    aktUpIiPoPresudiPredlog,
    ponistenoPrvoIDrugo,
    jeVusrh,
    visokiUpravniSudTekst,
    izreka: izreka.slice(0, 700),
    pravniLijekRok,
    sudac,
  };
}

export async function parseCourtPacket(files: FileInput[]): Promise<ExtractedCourtCase> {
  const fileTexts: { name: string; text: string; role: FileRole }[] = [];

  for (const f of files) {
    let text = '';
    const nameLower = f.name.toLowerCase();
    try {
      if (nameLower.endsWith('.pdf')) {
        const parsed = await extractVisualOrderedPdfText(f.buffer);
        text = parsed.text || '';
      } else {
        text = f.buffer.toString('utf-8');
      }
    } catch (err) {
      console.warn(`Neuspjelo čitanje teksta iz ${f.name}:`, err);
    }

    const role = detectFileRole(f.name, text);
    fileTexts.push({ name: f.name, text, role });
  }

  const allText = fileTexts.map((ft) => `--- DATOTEKA: ${ft.name} ---\n${ft.text}`).join('\n\n');
  const presudaFile = fileTexts.find((f) => f.role === 'presuda');
  const nalogFile = fileTexts.find((f) => f.role === 'nalog');
  const tuzbaFile = fileTexts.find((f) => f.role === 'tuzba');
  const zalbaFile = fileTexts.find((f) => f.role === 'zalba');
  const pozivFile = fileTexts.find((f) => f.role === 'poziv');
  const potvrdaFile = fileTexts.find((f) => f.role === 'potvrda');

  const presudaText = presudaFile?.text || '';
  const nalogText = nalogFile?.text || '';
  const tuzbaText = tuzbaFile?.text || '';
  const zalbaText = zalbaFile?.text || '';
  const potvrdaText = potvrdaFile?.text || allText;

  // Odredi tip paketa
  const mentionsAppealDelivery =
    /dostavlja\s+se\s+[žz]alba|[žz]alba\s+(?:tu[žz]itelja\s+)?na\s+odgovor|odgovor\s+na\s+[žz]albu|vrste\s+[ŽZ]alba|[žz]alba\s+protiv\s+presude/i.test(
      `${potvrdaText}\n${nalogText}\n${zalbaText.slice(0, 2000)}`
    );

  let tipPaketa: CourtPacketType = 'nova_tuzba';
  if (
    presudaFile ||
    /vrste\s+(?:Presuda|Rje[šs]enje\s*-\s*obustava|Rje[šs]enje\s*-\s*odbacivanje)/i.test(potvrdaText)
  ) {
    tipPaketa = 'presuda';
  } else if ((zalbaFile || mentionsAppealDelivery) && !tuzbaFile) {
    tipPaketa = 'zalba_vus';
  } else if (pozivFile && !tuzbaFile && !nalogFile) {
    tipPaketa = 'podnesak_poziv';
  }

  // 1. DETERMINISTIČKO IZDVAJANJE POSLOVNIH BROJEVA
  const primarySearchText = `${potvrdaText}\n${presudaText.slice(0, 1500)}\n${nalogText.slice(0, 1500)}`;
  const puniMatch =
    potvrdaText.match(/oznake\s+((?:Us[žz]|Us\s*[Il1])\s*-?\s*\d+\/\d{2,4}(?:-\d+)?)/i) ||
    presudaText.match(/Poslovni\s+broj:\s*((?:Us[žz]|Us\s*[Il1])\s*-?\s*\d+\/\d{2,4}(?:-\d+)?)/i) ||
    nalogText.match(/Poslovni\s+broj:\s*((?:Us[žz]|Us\s*[Il1])\s*-?\s*\d+\/\d{2,4}(?:-\d+)?)/i) ||
    potvrdaText.match(/predmeta\s+((?:Us[žz]|Us\s*[Il1])\s*-?\s*\d+\/\d{2,4}(?:-\d+)?)/i);

  const puniPoslovniBrojAkta = puniMatch
    ? puniMatch[1].replace(/\s+/g, ' ').trim()
    : undefined;

  const allCaseNumbers = extractAllCaseNumbersFromText(
    `${primarySearchText}\n${fileTexts.map((f) => f.name).join(' ')}\n${allText.slice(0, 8000)}`
  );

  let poslovniBroj = '';
  if (puniPoslovniBrojAkta) {
    const norm = normalizePoslovniBroj(puniPoslovniBrojAkta);
    poslovniBroj = norm
      ? norm.type === 'usz'
        ? `Usž-${norm.num}/${norm.year}`
        : `Us I-${norm.num}/${norm.year}`
      : puniPoslovniBrojAkta.replace(/-\d+$/, '');
  } else if (allCaseNumbers.length > 0) {
    poslovniBroj = allCaseNumbers[0];
  }

  const primaryNorm = normalizePoslovniBroj(poslovniBroj);
  const sekundarniPoslovniBrojevi = allCaseNumbers.filter((cn) => {
    const n = normalizePoslovniBroj(cn);
    return n && (!primaryNorm || n.key !== primaryNorm.key);
  });

  // Sud (prioritet zaglavlje presude / potvrde)
  const sudHeaderText = `${potvrdaText}\n${presudaText.slice(0, 1000)}\n${nalogText.slice(0, 1000)}\n${allText.slice(0, 2000)}`;
  let sud = 'Upravni sud u Zagrebu';
  if (/visoki\s+upravni\s+sud|VUSRH|\bUs[žz]-/i.test(sudHeaderText.slice(0, 1200))) {
    sud = 'Visoki upravni sud Republike Hrvatske';
  } else if (/upravni\s+sud\s+u\s+splitu|US\s*ST/i.test(sudHeaderText)) {
    sud = 'Upravni sud u Splitu';
  } else if (/upravni\s+sud\s+u\s+rijeci|US\s*RI/i.test(sudHeaderText)) {
    sud = 'Upravni sud u Rijeci';
  } else if (/upravni\s+sud\s+u\s+osijeku|US\s*OS/i.test(sudHeaderText)) {
    sud = 'Upravni sud u Osijeku';
  } else if (/upravni\s+sud\s+u\s+zagrebu|US\s*ZG/i.test(sudHeaderText)) {
    sud = 'Upravni sud u Zagrebu';
  }

  // Datum primitka s Potvrde o preuzimanju (PRIORITET: stvarni datum preuzimanja, ne slanja!)
  let datumPreuzimanjaObj: Date | null = null;
  const preuzetoMatch =
    potvrdaText.match(/dana\s+(\d{1,2}\.\d{1,2}\.\d{4}\.?)\s+preuzeo/i) ||
    potvrdaText.match(/preuzeo\s+navedena\s+pismena.*?(\d{1,2}\.\d{1,2}\.\d{4}\.?)/i) ||
    potvrdaText.match(/dostava\s+izvr[sš]ena\s+dana\s+(\d{1,2}\.\d{1,2}\.\d{4}\.?)/i) ||
    potvrdaText.match(/otprema\s+od\s+(\d{1,2}\.\d{1,2}\.\d{4}\.?)/i) ||
    potvrdaText.match(/poslana\s+sljedeća\s+pismena.*?dana\s+(\d{1,2}\.\d{1,2}\.\d{4}\.?)/i);

  if (preuzetoMatch) {
    datumPreuzimanjaObj = parseCroatianDate(preuzetoMatch[1]);
  }
  if (!datumPreuzimanjaObj) {
    datumPreuzimanjaObj = new Date();
  }

  // Format datuma bez timezone pomaka
  const yyyy = datumPreuzimanjaObj.getFullYear();
  const mm = String(datumPreuzimanjaObj.getMonth() + 1).padStart(2, '0');
  const dd = String(datumPreuzimanjaObj.getDate()).padStart(2, '0');
  const datumPreuzimanjaStr = `${yyyy}-${mm}-${dd}`;
  const datumPreuzimanjaFormat = formatHrDate(datumPreuzimanjaObj);

  // Rok u danima (za tužbu / odgovor na tužbu ili odgovor na žalbu)
  let rokDana = tipPaketa === 'zalba_vus' ? 15 : 30;
  const targetNalogText = nalogText || zalbaText || allText;
  if (/roku\s+od\s+60\s+dana/i.test(targetNalogText)) {
    rokDana = 60;
  } else if (/roku\s+od\s+30\s+dana/i.test(targetNalogText)) {
    rokDana = 30;
  } else if (/roku\s+od\s+15\s+dana/i.test(targetNalogText)) {
    rokDana = 15;
  } else if (/roku\s+od\s+(\d+)\s+dana/i.test(targetNalogText)) {
    const rm = targetNalogText.match(/roku\s+od\s+(\d+)\s+dana/i);
    if (rm) rokDana = parseInt(rm[1], 10);
  }

  // OIB tužitelja (ignoriraj OIB Ministarstva 59951999361!)
  let oib: string | undefined = undefined;
  const ministryOib = '59951999361';
  const oibInTuziteljContext = (presudaText || nalogText || tuzbaText || allText).match(
    /tu[žz]itelj(?:a|ice)?[\s\S]{0,180}?OIB:\s*(\d{11})/i
  );
  if (oibInTuziteljContext && oibInTuziteljContext[1] !== ministryOib) {
    oib = oibInTuziteljContext[1];
  } else {
    for (const m of allText.matchAll(/OIB:\s*(\d{11})/gi)) {
      if (m[1] !== ministryOib) {
        oib = m[1];
        break;
      }
    }
  }

  // Tužitelj regex fallback
  let regexTuzitelj = '';
  const tuziteljSource = presudaText || tuzbaText || nalogText || allText;
  const tuziteljMatch =
    tuziteljSource.match(
      /Tu[žz]itelj(?:ica)?:\s*[\r\n\s]*([A-ZČĆĐŠŽa-zčćđšž\s\.-]+?)(?:,|\s+iz\s+|\s+OIB:|\s+Ulica|\s+koj[ea]g?|\r?\n)/i
    ) ||
    tuziteljSource.match(
      /upravnom\s+sporu\s+tu[žz]itelj(?:a|ice)\s+([A-ZČĆĐŠŽa-zčćđšž\s\.-]+?)(?:,|\s+iz\s+|\s+OIB:|\s+zastupan)/i
    );
  if (tuziteljMatch) {
    regexTuzitelj = tuziteljMatch[1].replace(/\s+/g, ' ').trim();
  }

  // Opunomoćenik regex fallback
  let regexOpunomocenik = '';
  const opMatch =
    allText.match(/(?:opunomoćeniku|opunomoćenik|punomoćnik)\s+([A-ZČĆĐŠŽa-zčćđšž\s\.-]+?,\s*odvjetnik[^\r\n,]*)/i) ||
    allText.match(/ODVJETNIK\s*[\r\n\s]*([A-ZČĆĐŠŽ\s]+)/i);
  if (opMatch) {
    regexOpunomocenik = opMatch[1].replace(/\s+/g, ' ').trim();
  }

  // Šutnja uprave ili pobijanje rješenja
  const normalizedAllForSutnja = allText.replace(/\s+/g, ' ');
  let isSutnja = false;
  if (
    /[sš]utnj[aeiu]\s+(?:uprav[en]|upravnog\s+tijela|administracij)/i.test(normalizedAllForSutnja) ||
    /propu[sš]tanj[aeu]\s+dono[sš]enj[aeu]\s+(?:pojedina[cč]ne\s+)?(?:odluk|rje[sš]enj|upravnog\s+akta)/i.test(normalizedAllForSutnja) ||
    /nedono[sš]enj[aeu]\s+(?:upravnog\s+akta|pojedina[cč]ne\s+odluke|rje[sš]enja)/i.test(normalizedAllForSutnja) ||
    /radi\s+dono[sš]enj[aeu]\s+pojedina[cč]ne\s+odluke/i.test(normalizedAllForSutnja) ||
    /nije\s+donijel[oa]\s+(?:rje[sš]enje|odluku|upravni\s+akt)\s+(?:o|po)\s+[zž]albi/i.test(normalizedAllForSutnja) ||
    /nije\s+donesen[oa]\s+(?:rje[sš]enje|odluka)\s+(?:o|po|protiv)/i.test(normalizedAllForSutnja) ||
    /ne\s*rje[sš]avanjem\s+(?:o|po)\s+[zž]albi/i.test(normalizedAllForSutnja) ||
    /[cč]lank(?:a|u)\s+24\.(?:\s+stavk(?:a|u)\s+\d+\.)?\s+Zakona\s+o\s+upravnim\s+sporovima/i.test(normalizedAllForSutnja) ||
    /[cč]l\.\s*24\.(?:\s*st\.\s*\d+\.)?\s*ZUS/i.test(normalizedAllForSutnja) ||
    fileTexts.some((ft) => /[sš]utnj/i.test(ft.name))
  ) {
    isSutnja = true;
  }

  // Odvojeno izdvajanje drugostupanjske (UP/II-) i prvostupanjske (UP/I-) KLASE
  const upIiMatch = allText.match(/(?:KLASA:\s*|kl\.?:\s*)?(UP\/II-\s*[\dA-Za-z\/-]+)/i);
  const upIMatch = allText.match(/(?:KLASA:\s*|kl\.?:\s*)?(UP\/I-\s*[\dA-Za-z\/-]+)/i);
  const upIiKlasa = upIiMatch ? upIiMatch[1].replace(/\s+/g, '').replace(/[.,;:)\]]+$/, '') : undefined;
  const upIKlasa = upIMatch ? upIMatch[1].replace(/\s+/g, '').replace(/[.,;:)\]]+$/, '') : undefined;

  // Deterministička presuda ako je paket presuda
  let presudaPodaci: ExtractedPresudaData | undefined = undefined;
  if (tipPaketa === 'presuda') {
    presudaPodaci = deterministicParsePresuda({
      presudaText: presudaText || allText,
      potvrdaText,
      presudaFileName: presudaFile?.name || files[0]?.name || '',
      datumPreuzimanjaObj,
      datumPreuzimanjaFormat,
      sud,
      puniBroj: puniPoslovniBrojAkta || poslovniBroj,
      allText,
    });
  }

  // Deterministička žalba na presudu (VUSRH) ako je paket zalba_vus
  let zalbaPodaci: ExtractedZalbaData | undefined = undefined;
  if (tipPaketa === 'zalba_vus') {
    const combinedZalba = `${potvrdaText}\n${nalogText}\n${zalbaText}\n${allText}`;
    const vusNumMatch = allCaseNumbers.find((cn) => /^us[žz]-/i.test(cn));
    const traziOdgovor =
      /dostavlja\s+se[^.\n]{0,120}na\s+odgovor|poziva\s+se\s+tu[žz]enik[^.\n]{0,120}odgovor|odgovor\s+na\s+[žz]albu\s+u\s+roku|u\s+roku\s+od\s+\d+\s+dana[^.\n]{0,100}odgovor\s+na\s+[žz]albu/i.test(
        combinedZalba
      );
    const isMinistryAppellant =
      /tu[žz]enik[\s\S]{0,80}(?:podnosi|izjavljuje)\s+[žz]albu|[žz]alba\s+tu[žz]enika/i.test(combinedZalba);
    const zalitelj: ExtractedZalbaData['zalitelj'] = isMinistryAppellant ? 'tuzenik' : 'tuzitelj';
    const zaliteljOpis = zalitelj === 'tuzenik' ? 'Tuženik (Ministarstvo)' : 'Tužitelj';

    const rokOdgovorDana = traziOdgovor ? rokDana : null;
    const rokOdgovorCalc =
      traziOdgovor && rokOdgovorDana
        ? calculateZupRok(datumPreuzimanjaStr, rokOdgovorDana, 'zus_odgovor_zalba_15')
        : null;
    const rokOdgovorDatum = rokOdgovorCalc
      ? formatHrDate(new Date(`${rokOdgovorCalc.konacniIstekRoka}T00:00:00`))
      : undefined;

    const zalbaPresudaTekst =
      traziOdgovor && rokOdgovorDatum
        ? `Žalba (${zaliteljOpis.toLowerCase()}) zaprimljena ${datumPreuzimanjaFormat} — rok za odgovor na žalbu ${rokOdgovorDatum}`
        : `Žalba (${zaliteljOpis.toLowerCase()}) zaprimljena ${datumPreuzimanjaFormat}`;
    const visokiUpravniSudTekst = vusNumMatch
      ? `${vusNumMatch} — u tijeku pred VUSRH`
      : `U tijeku pred VUSRH (žalba od ${datumPreuzimanjaFormat})`;

    zalbaPodaci = {
      zalitelj,
      zaliteljOpis,
      datumZaprimanjaZalbe: datumPreuzimanjaFormat,
      traziOdgovorNaZalbu: traziOdgovor,
      rokOdgovorDana,
      rokOdgovorDatum,
      vusPoslovniBroj: vusNumMatch,
      zalbaPresudaTekst,
      visokiUpravniSudTekst,
    };
  }

  // 2. AI ENRICHMENT POMOĆU GEMINI MODELA (specijaliziran prema tipu paketa!)
  let aiData: {
    tuzitelj?: string;
    opunomocenik?: string;
    predmet?: string;
    sazetak?: string;
    vrstaSpora?: string;
    presudaTekst?: string;
    ishodKategorija?: PresudaIshodKategorija;
    datumPresude?: string;
    imaTroskova?: boolean;
    troskoviIznos?: string;
    troskoviRokDana?: number | null;
    obvezaDonosenjaAkta?: boolean;
    rokZaAktDana?: number | null;
    ponistenoPrvoIDrugo?: boolean;
    izreka?: string;
    pravniLijekRok?: string;
    sudac?: string;
    jeVusrh?: boolean;
    visokiUpravniSudTekst?: string;
    zalitelj?: 'tuzitelj' | 'tuzenik' | 'zainteresirana_osoba' | 'nepoznato';
    datumZalbe?: string;
    traziOdgovorNaZalbu?: boolean;
    rokOdgovorDana?: number | null;
    vusPoslovniBroj?: string;
    zalbeniRazlozi?: string;
  } = {};

  try {
    const prompt =
      tipPaketa === 'presuda'
        ? `Analiziraj dostavljenu PRESUDU / ODLUKU upravnog suda u RH (e-Komunikacija):
${allText.slice(0, 14000)}

Izvuci točne podatke u čistom JSON formatu:
{
  "tuzitelj": "Točno ime i prezime fizičke osobe u NOMINATIVU (npr. 'Frano Ćalušić', NE u genitivu 'Frane Ćalušića'!) ili puni naziv pravne osobe",
  "opunomocenik": "Ime odvjetnika ili punomoćnika tužitelja ako postoji, inače ''",
  "sudac": "Ime i prezime suca ako je navedeno, inače ''",
  "vrstaSpora": "'Šutnja uprave' ako se spor vodio zbog šutnje uprave / nedonošenja rješenja o žalbi, inače 'Pobijanje rješenja'",
  "predmet": "Kratki naziv pravnog područja: npr. 'ovrha nuv', 'nuv', 'vodni doprinos', 'ozakonjenje', 'zakup jvd'",
  "ishodKategorija": "TOČNO JEDNA OD: 'odbijeno' (odbijen tužbeni zahtjev), 'odbaceno' (odbačena tužba), 'obustavljeno' (obustavljen spor), 'ponisteno_ii' (poništeno samo II. rješenje Ministarstva), 'ponisteno_i_i_ii' (poništeno i I. i II. rješenje), 'nalog_donosenje' (naloženo Ministarstvu donijeti rješenje u roku), 'djelomicno' (djelomično poništeno), 'vus_potvrdjeno' (VUSRH odbio žalbu/potvrdio presudu), 'vus_preinaceno' (VUSRH uvažio žalbu/preinačio), 'ostalo'",
  "presudaTekst": "Kratki kanonski zapis ishoda za službenu tablicu (npr. 'Odbijena tužba', 'Odbačena tužba', 'Obustavljen spor', 'Poništeno II. rješenje i vraćeno na ponovni postupak', 'Poništeno I. i II. rješenje', 'Naloženo donošenje rješenja u roku od 60 dana'). VAŽNO: za odbijenu tužbu napiši kratko 'Odbijena tužba', NE piši riječ 'poništenje' unutra!",
  "datumPresude": "Datum donošenja presude u formatu DD.MM.YYYY. (npr. '24.11.2026.')",
  "imaTroskova": true ISKLJUČIVO ako je sud u IZRECI naložio tuženiku (Ministarstvu) da plati troškove spora tužitelju! Ako je zahtjev tužitelja za troškove ODBIJEN (makar se u obrazloženju spominje iznos koji je tužitelj tražio npr. 2.500 EUR!), OBAVEZNO stavi false!,
  "troskoviIznos": "Samo ako je imaTroskova=true, točan dosuđeni iznos (npr. '1.250,00 EUR'), inače ''",
  "troskoviRokDana": broj dana za plaćanje dosuđenih troškova ako je imaTroskova=true (npr. 15 ili 60), inače null,
  "obvezaDonosenjaAkta": true ako Ministarstvo nakon ove presude mora donijeti novo drugostupanjsko rješenje (poništeno samo II. st. rješenje ili naloženo donošenje); false ako je tužba odbijena/odbačena/obustavljena ILI ako su poništena i I. i II. st. rješenja,
  "rokZaAktDana": broj dana za donošenje novog rješenja (npr. 60 ili 30) ako je obvezaDonosenjaAkta=true, inače null,
  "ponistenoPrvoIDrugo": true ako je sud poništio i prvostupanjsko i drugostupanjsko rješenje, inače false,
  "jeVusrh": true ako je ovu odluku donio Visoki upravni sud RH (Usž-), inače false,
  "visokiUpravniSudTekst": "Ako je jeVusrh=true, kratki sažetak odluke VUSRH s brojem i datumom, inače ''",
  "izreka": "Sažeta i vjerna izreka odluke (točke I., II. ...)",
  "pravniLijekRok": "Npr. 'Žalba VUSRH u roku od 15 dana od dostave' ili 'Žalba nije dopuštena (pravomoćno)'",
  "sazetak": "Kratki pravni sažetak presude u 2-3 rečenice: kako je sud odlučio, ključni razlog iz obrazloženja i odluka o troškovima."
}
Vrati isključivo validan JSON bez markdown backtickova.`
        : tipPaketa === 'zalba_vus'
        ? `Analiziraj dostavljenu ŽALBU NA PRESUDU upravnog suda (postupak pred Visokim upravnim sudom RH — e-Komunikacija):
${allText.slice(0, 14000)}

Izvuci točne podatke u čistom JSON formatu:
{
  "tuzitelj": "Točno ime i prezime fizičke osobe u NOMINATIVU ili puni naziv pravne osobe koja je tužitelj",
  "opunomocenik": "Ime odvjetnika ili punomoćnika tužitelja ako postoji, inače ''",
  "predmet": "Kratki naziv pravnog područja: npr. 'ovrha nuv', 'nuv', 'vodni doprinos', 'ozakonjenje'",
  "zalitelj": "TOČNO JEDNA OD: 'tuzitelj' (ako žalbu izjavljuje tužitelj), 'tuzenik' (ako žalbu izjavljuje Ministarstvo), 'zainteresirana_osoba', 'nepoznato'",
  "datumZalbe": "Datum sastavljanja/podnošenja žalbe u formatu DD.MM.YYYY. ako je naveden, inače ''",
  "traziOdgovorNaZalbu": true ako sud u popratnom dopisu/rješenju poziva tuženika (Ministarstvo) da podnese odgovor na žalbu u zadanom roku (npr. 15 dana), inače false,
  "rokOdgovorDana": broj dana za odgovor na žalbu ako je traziOdgovorNaZalbu=true (npr. 15), inače null,
  "vusPoslovniBroj": "Poslovni broj VUSRH (npr. 'Usž-1234/2026') ako je već naveden u dokumentu, inače ''",
  "zalbeniRazlozi": "Sažetak glavnih žalbenih razloga i prijedloga žalitelja u 2-3 rečenice (npr. bitna povreda pravila postupka, pogrešna primjena materijalnog prava, zastara...)",
  "sazetak": "Kratki prikaz žalbe i faze pred VUSRH u 2-3 rečenice: tko je podnio žalbu, protiv koje presude i ima li Ministarstvo rok za odgovor na žalbu."
}
Vrati isključivo validan JSON bez markdown backtickova.`
        : `Analiziraj tekst dostavljenog paketa sa suda (upravni spor u RH):
${allText.slice(0, 12000)}

Molim te izvuci točne podatke u čistom JSON formatu:
{
  "tuzitelj": "Točno puno ime i prezime fizičke osobe u NOMINATIVU ili točan naziv pravne osobe koja je tužitelj (npr. Matko Vela)",
  "opunomocenik": "Ime odvjetnika ili punomoćnika tužitelja ako postoji (npr. Zoran Antunović, odvjetnik u Makarskoj)",
  "vrstaSpora": "Šutnja uprave" ako tužitelj tuži zbog propuštanja donošenja odluke u propisanom roku / nedonošenja upravnog akta o žalbi / šutnje upravnog tijela (čl. 24. ZUS) — VAŽNO: čak i kada sud u rješenju ili tužitelj u tužbi navodi točnu KLASU prvostupanjskog rješenja Hrvatskih voda (UP/I-...) protiv kojeg je žalba podnesena, radi se o 'Šutnja uprave' ako drugostupanjsko rješenje Ministarstva (UP/II-...) nije bilo doneseno! Koristi "Pobijanje rješenja" ISKLJUČIVO ako tužitelj pobija već doneseno drugostupanjsko rješenje (UP/II-...).,
  "predmet": "Jedna ili dvije riječi za pravno područje: npr. 'nuv', 'vodni doprinos', 'ozakonjenje', 'zakup jvd', 'troškovi postupka'",
  "sazetak": "Sažeti i precizni pravni prikaz podneska/tužbe u 2-3 rečenice: što stranka ili sud traži, koji akt se navodi i koji je rok."
}
Vrati isključivo validan JSON bez markdown backtickova.`;

    const { text: aiResponse } = await generateText({
      model: google('gemini-3.8-flash'),
      prompt,
    });

    const cleanJson = aiResponse.replace(/```json/gi, '').replace(/```/g, '').trim();
    aiData = JSON.parse(cleanJson);
  } catch (err) {
    console.warn('AI obogaćivanje nije uspjelo (koristim deterministički fallback):', err);
  }

  // Spoji AI podatke s determinističkim podacima presude
  if (tipPaketa === 'presuda' && presudaPodaci) {
    const validCategories: PresudaIshodKategorija[] = [
      'odbijeno',
      'odbaceno',
      'obustavljeno',
      'ponisteno_ii',
      'ponisteno_i_i_ii',
      'nalog_donosenje',
      'djelomicno',
      'vus_potvrdjeno',
      'vus_preinaceno',
      'ostalo',
    ];

    const finalCat: PresudaIshodKategorija =
      aiData.ishodKategorija && validCategories.includes(aiData.ishodKategorija)
        ? aiData.ishodKategorija
        : presudaPodaci.ishodKategorija;

    const finalJeVusrh = aiData.jeVusrh !== undefined ? Boolean(aiData.jeVusrh) : presudaPodaci.jeVusrh;
    const finalPonistenoOba =
      finalCat === 'ponisteno_i_i_ii' || Boolean(aiData.ponistenoPrvoIDrugo) || presudaPodaci.ponistenoPrvoIDrugo;

    const finalObvezaAkt = finalPonistenoOba
      ? false
      : aiData.obvezaDonosenjaAkta !== undefined
      ? Boolean(aiData.obvezaDonosenjaAkta)
      : presudaPodaci.obvezaDonosenjaAkta;

    const finalRokAktDana = finalObvezaAkt
      ? aiData.rokZaAktDana || presudaPodaci.rokZaAktDana || 60
      : null;

    const finalImaTroskova =
      aiData.imaTroskova !== undefined ? Boolean(aiData.imaTroskova) : presudaPodaci.imaTroskova;
    const finalTroskoviIznos = finalImaTroskova
      ? aiData.troskoviIznos || presudaPodaci.troskoviIznos
      : undefined;
    const finalTroskoviRokDana = finalImaTroskova
      ? aiData.troskoviRokDana || presudaPodaci.troskoviRokDana || 60
      : null;

    let finalTroskoviNapomena = '';
    if (finalImaTroskova && finalTroskoviIznos) {
      const rokCostDate = finalTroskoviRokDana
        ? formatHrDate(addDaysToDate(datumPreuzimanjaObj, finalTroskoviRokDana))
        : '';
      finalTroskoviNapomena = rokCostDate
        ? `${finalTroskoviIznos} - rok ${rokCostDate}`
        : `${finalTroskoviIznos}`;
    } else if (!finalImaTroskova) {
      finalTroskoviNapomena = presudaPodaci.troskoviNapomena || 'Nema troškova';
    }

    let finalAktPredlog = presudaPodaci.aktUpIiPoPresudiPredlog;
    if (finalObvezaAkt && finalRokAktDana) {
      finalAktPredlog = `rok ${formatHrDate(addDaysToDate(datumPreuzimanjaObj, finalRokAktDana))}`;
    } else if (!finalObvezaAkt) {
      finalAktPredlog = undefined;
    }

    presudaPodaci = {
      ...presudaPodaci,
      ishodKategorija: finalCat,
      ishodBucket: classifyIshodBucketFromCategory(finalCat),
      presudaTekst: (aiData.presudaTekst || '').trim() || presudaPodaci.presudaTekst,
      datumPresude: (aiData.datumPresude || '').trim() || presudaPodaci.datumPresude,
      datumZapPresude: datumPreuzimanjaFormat,
      imaTroskova: finalImaTroskova,
      troskoviIznos: finalTroskoviIznos,
      troskoviRokDana: finalTroskoviRokDana,
      troskoviNapomena: finalTroskoviNapomena,
      obvezaDonosenjaAkta: finalObvezaAkt,
      rokZaAktDana: finalRokAktDana,
      aktUpIiPoPresudiPredlog: finalAktPredlog,
      ponistenoPrvoIDrugo: finalPonistenoOba,
      jeVusrh: finalJeVusrh,
      visokiUpravniSudTekst: (aiData.visokiUpravniSudTekst || '').trim() || presudaPodaci.visokiUpravniSudTekst,
      izreka: (aiData.izreka || '').trim() || presudaPodaci.izreka,
      pravniLijekRok: (aiData.pravniLijekRok || '').trim() || presudaPodaci.pravniLijekRok,
      sudac: (aiData.sudac || '').trim() || presudaPodaci.sudac,
    };
  }

  // Spoji AI podatke s determinističkim podacima žalbe (VUSRH)
  if (tipPaketa === 'zalba_vus' && zalbaPodaci) {
    const validZalitelj: Array<ExtractedZalbaData['zalitelj']> = [
      'tuzitelj',
      'tuzenik',
      'zainteresirana_osoba',
      'nepoznato',
    ];
    const finalZalitelj: ExtractedZalbaData['zalitelj'] =
      aiData.zalitelj && validZalitelj.includes(aiData.zalitelj)
        ? aiData.zalitelj
        : zalbaPodaci.zalitelj;
    const finalZaliteljOpis =
      finalZalitelj === 'tuzenik'
        ? 'Tuženik (Ministarstvo)'
        : finalZalitelj === 'zainteresirana_osoba'
        ? 'Zainteresirana osoba'
        : 'Tužitelj';

    const finalTraziOdgovor =
      aiData.traziOdgovorNaZalbu !== undefined
        ? Boolean(aiData.traziOdgovorNaZalbu)
        : zalbaPodaci.traziOdgovorNaZalbu;
    const finalRokDana = finalTraziOdgovor
      ? aiData.rokOdgovorDana || zalbaPodaci.rokOdgovorDana || 15
      : null;

    let finalRokDatum = zalbaPodaci.rokOdgovorDatum;
    if (finalTraziOdgovor && finalRokDana) {
      const calc = calculateZupRok(datumPreuzimanjaStr, finalRokDana, 'zus_odgovor_zalba_15');
      finalRokDatum = formatHrDate(new Date(`${calc.konacniIstekRoka}T00:00:00`));
    } else if (!finalTraziOdgovor) {
      finalRokDatum = undefined;
    }

    const finalVusBroj = (aiData.vusPoslovniBroj || '').trim() || zalbaPodaci.vusPoslovniBroj;
    const finalZalbaTekst =
      finalTraziOdgovor && finalRokDatum
        ? `Žalba (${finalZaliteljOpis.toLowerCase()}) zaprimljena ${datumPreuzimanjaFormat} — rok za odgovor na žalbu ${finalRokDatum}`
        : `Žalba (${finalZaliteljOpis.toLowerCase()}) zaprimljena ${datumPreuzimanjaFormat}`;
    const finalVusTekst = finalVusBroj
      ? `${finalVusBroj} — u tijeku pred VUSRH`
      : `U tijeku pred VUSRH (žalba od ${datumPreuzimanjaFormat})`;

    zalbaPodaci = {
      ...zalbaPodaci,
      zalitelj: finalZalitelj,
      zaliteljOpis: finalZaliteljOpis,
      datumZalbe: (aiData.datumZalbe || '').trim() || zalbaPodaci.datumZalbe,
      traziOdgovorNaZalbu: finalTraziOdgovor,
      rokOdgovorDana: finalRokDana,
      rokOdgovorDatum: finalRokDatum,
      vusPoslovniBroj: finalVusBroj,
      zalbaPresudaTekst: finalZalbaTekst,
      visokiUpravniSudTekst: finalVusTekst,
      zalbeniRazlozi: (aiData.zalbeniRazlozi || '').trim() || zalbaPodaci.zalbeniRazlozi,
    };
  }

  // Izračun roka prema ZUS/ZUP kalkulatoru (za tužbu ili odgovor na žalbu)
  const effectiveRokDana =
    tipPaketa === 'zalba_vus' && zalbaPodaci?.rokOdgovorDana
      ? zalbaPodaci.rokOdgovorDana
      : rokDana;
  const rokCalc = calculateZupRok(
    datumPreuzimanjaStr,
    effectiveRokDana,
    tipPaketa === 'zalba_vus'
      ? 'zus_odgovor_zalba_15'
      : effectiveRokDana === 60
      ? 'zus_odgovor_tuzba_60'
      : 'zus_odgovor_tuzba_30'
  );

  const tuziteljFinal = aiData.tuzitelj || regexTuzitelj || (oib ? `Tužitelj (OIB: ${oib})` : 'Tužitelj');
  const opunomocenikFinal = aiData.opunomocenik || regexOpunomocenik;

  const isSutnjaFinal =
    !upIiKlasa &&
    (isSutnja ||
      (aiData.vrstaSpora || '').toLowerCase().includes('šutnj') ||
      (aiData.vrstaSpora || '').toLowerCase().includes('sutnj'));

  const vrstaSporaFinal: ExtractedCourtCase['vrstaSpora'] = isSutnjaFinal
    ? 'Šutnja uprave'
    : 'Pobijanje rješenja';

  const prvostupanjskiAkt = upIKlasa ? `KLASA: ${upIKlasa}` : undefined;
  const pobijaniAktFinal = isSutnjaFinal
    ? upIKlasa
      ? `Šutnja uprave (I. stupanj: ${upIKlasa})`
      : 'Šutnja uprave'
    : upIiKlasa
    ? `KLASA: ${upIiKlasa}`
    : upIKlasa
    ? `KLASA: ${upIKlasa}`
    : undefined;

  const dRok = new Date(`${rokCalc.konacniIstekRoka}T00:00:00`);
  const rokDospijecaFormat = formatHrDate(dRok);

  const detektiraneDatoteke = {
    potvrda: potvrdaFile?.name,
    presuda: presudaFile?.name,
    dopisNalog: nalogFile?.name,
    tuzba: tuzbaFile?.name,
    zalba: zalbaFile?.name,
    poziv: pozivFile?.name,
    ostalo: fileTexts.filter((f) => f.role === 'ostalo').map((f) => f.name),
  };

  let defaultSazetak = '';
  if (tipPaketa === 'presuda' && presudaPodaci) {
    defaultSazetak = `Presuda ${puniPoslovniBrojAkta || poslovniBroj}${
      presudaPodaci.datumPresude ? ` od ${presudaPodaci.datumPresude}` : ''
    } (zaprimljeno ${datumPreuzimanjaFormat}): ${presudaPodaci.presudaTekst}. ${
      presudaPodaci.imaTroskova && presudaPodaci.troskoviIznos
        ? `Dosuđeni troškovi: ${presudaPodaci.troskoviIznos}.`
        : 'Nema dosuđenih troškova protiv Ministarstva.'
    }`;
  } else if (tipPaketa === 'zalba_vus' && zalbaPodaci) {
    defaultSazetak = `${zalbaPodaci.zaliteljOpis} je izjavio žalbu protiv prvostupanjske presude u predmetu ${poslovniBroj} (zaprimljeno ${datumPreuzimanjaFormat}). Predmet je u žalbenoj fazi pred Visokim upravnim sudom RH.${
      zalbaPodaci.traziOdgovorNaZalbu && zalbaPodaci.rokOdgovorDatum
        ? ` Sud je pozvao na odgovor na žalbu do ${zalbaPodaci.rokOdgovorDatum}.`
        : ''
    }`;
  } else {
    defaultSazetak = `Tužitelj ${tuziteljFinal} podnio je tužbu ${sud}-u (${poslovniBroj}). Sud je naložio dostavu odgovora na tužbu i spisa u roku od ${rokDana} dana (do ${rokDospijecaFormat}).`;
  }

  // Automatska bilješka za presudu ili žalbu VUSRH
  let autoBiljeska: string | undefined = undefined;
  if (tipPaketa === 'presuda' && presudaPodaci) {
    const parts: string[] = [];
    parts.push(
      `Presuda ${puniPoslovniBrojAkta || poslovniBroj}${
        presudaPodaci.datumPresude ? ` od ${presudaPodaci.datumPresude}` : ''
      } (zaprimljeno ${datumPreuzimanjaFormat}) — ${presudaPodaci.presudaTekst}`
    );
    if (presudaPodaci.imaTroskova && presudaPodaci.troskoviNapomena) {
      parts.push(`Troškovi: ${presudaPodaci.troskoviNapomena}`);
    } else if (presudaPodaci.troskoviNapomena) {
      parts.push(presudaPodaci.troskoviNapomena);
    }
    if (presudaPodaci.pravniLijekRok) {
      parts.push(presudaPodaci.pravniLijekRok);
    }
    autoBiljeska = parts.join(' | ');
  } else if (tipPaketa === 'zalba_vus' && zalbaPodaci) {
    const parts: string[] = [];
    parts.push(zalbaPodaci.zalbaPresudaTekst);
    if (zalbaPodaci.vusPoslovniBroj) {
      parts.push(`VUSRH: ${zalbaPodaci.vusPoslovniBroj}`);
    }
    autoBiljeska = parts.join(' | ');
  }

  return {
    tipPaketa,
    sud,
    poslovniBroj: poslovniBroj || 'Us I-____/2026',
    puniPoslovniBrojAkta,
    sekundarniPoslovniBrojevi,
    tuzitelj: tuziteljFinal,
    oib,
    opunomocenik: opunomocenikFinal || undefined,
    vrstaSpora: vrstaSporaFinal,
    predmet: aiData.predmet || (isSutnjaFinal ? 'šutnja uprave' : 'upravni postupak'),
    pobijaniAkt: pobijaniAktFinal,
    prvostupanjskiAkt,
    datumPreuzimanja: datumPreuzimanjaStr,
    datumPreuzimanjaFormat,
    rokDana: effectiveRokDana,
    rokKalkulacija: rokCalc,
    rokDospijeca: rokCalc.konacniIstekRoka,
    rokDospijecaFormat,
    rjesavateljPreporuka: undefined, // Rješavatelj se popunjava iz postojećeg spora ili korisnikovog odabira
    sazetak: aiData.sazetak || defaultSazetak,
    autoBiljeska,
    presudaPodaci,
    zalbaPodaci,
    detektiraneDatoteke,
  };
}
