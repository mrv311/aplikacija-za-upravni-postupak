import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { supabaseServer as dbServer } from './supabase-server';
import { supabase as dbClient } from './supabase';
import {
  enrichSporoviWithZupRjesenja,
  type PovezanoDrugostupanjskoRjesenje,
} from './spor-zup-matcher';

export type { PovezanoDrugostupanjskoRjesenje };

export const EXCEL_SPOROVI_PATH =
  'C:\\Users\\dmalbasa\\OneDrive - Ministarstvo zaštite okoliša i zelene tranzicije\\P O S A O\\UPRAVNI SPOROVI\\TABLICA - upravni sporovi\\TABLICA - U P R A V N I  S P O R O V I.xlsx';

export const E_KOMUNIKACIJA_PATH =
  'C:\\Users\\dmalbasa\\OneDrive - Ministarstvo zaštite okoliša i zelene tranzicije\\P O S A O\\UPRAVNI SPOROVI\\e_komunikacija sa sudovima';

export interface TroskoviInfo {
  imaTroskova: boolean;
  iznos?: string;
  status: 'neplaceno' | 'poslan_nalog' | 'placeno' | 'nema_troskova';
  rokPlacanja?: string;
  rokPlacanjaDate?: string;
  danaDoRoka?: number | null;
  hitnost: 'isteklo' | 'danas' | 'kriticno' | 'hitno' | 'u_roku' | 'rijeseno' | 'nema';
  opis: string;
  bojaOznake?: 'zuto' | 'smedje' | 'zeleno' | 'crveno' | 'nema';
  nalogDatum?: string;
  izvorPolje?: string;
}

export interface UpravniSpor {
  id: string;
  rbr: number;
  rowNum: number;
  tuzitelj: string;
  oib?: string;
  sud: string;
  poslovniBroj: string;
  upIiRjesenje: string;
  predmet: string;
  rjesavatelj: string;
  tuzbaPreuzeta: string;
  odgovorNaTuzbu: string;
  presudaTroskovi: string;
  datumZapPresude: string;
  aktUpIiPoPresudi: string;
  zalbaPresuda: string;
  visokiUpravniSud: string;
  vrijednostNapomena: string;
  // Computed helpers
  isSutnjaUprave: boolean;
  isOdgovoreno: boolean;
  isPresudeno: boolean;
  hasZalbaNaPresudu?: boolean;
  isVusrhOdluceno?: boolean;
  isPredVusrh?: boolean;
  cekaOdgovorNaZalbu?: boolean;
  cekaAktPoPresudi?: boolean;
  isAktDone?: boolean;
  isPonistenoPrvoIDrugo?: boolean;
  rokVrsta?: 'odgovor_na_tuzbu' | 'akt_po_presudi' | 'odgovor_na_zalbu' | 'paricijski_rok' | 'nema';
  rokOpis?: string;
  rokDatum?: string | null;
  rokDatumObj?: string | null;
  danaDoRoka?: number | null;
  hitnost: 'isteklo' | 'danas' | 'kriticno' | 'hitno' | 'u_roku' | 'rijeseno' | 'nepoznato';
  fazaOpis: string;
  troskoviInfo?: TroskoviInfo;
  hasManualOverride?: boolean;
  manualSutnjaOverride?: boolean;
  isDismissed?: boolean;
  dismissedReason?: string;
  povezanoRjesenje?: PovezanoDrugostupanjskoRjesenje | null;
}

export const SPOROVI_OVERRIDES_PATH = path.join(process.cwd(), 'data', 'upravni-sporovi-overrides.json');

export interface SporOverride {
  oib?: string;
  aktUpIiPoPresudi?: string;
  odgovorNaTuzbu?: string;
  presudaTroskovi?: string;
  datumZapPresude?: string;
  zalbaPresuda?: string;
  visokiUpravniSud?: string;
  rjesavatelj?: string;
  vrijednostNapomena?: string;
  upIiRjesenje?: string;
  predmet?: string;
  isSutnjaUprave?: boolean;
  isDismissed?: boolean;
  dismissedReason?: string;
  updatedAt?: string;
}

/**
 * Provjerava ukazuje li tekst polja (akt, predmet, napomena...) na tužbu zbog šutnje uprave.
 */
export function detectIsSutnjaText(text?: string | null): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  if (/nije\s+[sš]utnj|ne\s+radi\s+se\s+o\s+[sš]utnj/i.test(lower)) {
    return false;
  }
  return (
    /[sš]utnj[aeiuo]?/i.test(lower) ||
    /nedono[sš]enj/i.test(lower) ||
    /propu[sš]tanj[aeu]\s+dono[sš]enj/i.test(lower)
  );
}

export function getSporoviOverridesFromFile(): Record<string, SporOverride> {
  if (fs.existsSync(SPOROVI_OVERRIDES_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(SPOROVI_OVERRIDES_PATH, 'utf8'));
    } catch {
      return {};
    }
  }
  return {};
}

let cachedDbOverrides: Record<string, SporOverride> | null = null;
let lastDbFetchTime = 0;

export async function getSporoviOverridesAsync(): Promise<Record<string, SporOverride>> {
  const fileOverrides = getSporoviOverridesFromFile();
  const now = Date.now();
  if (cachedDbOverrides && now - lastDbFetchTime < 5000) {
    return { ...fileOverrides, ...cachedDbOverrides };
  }

  try {
    const db = dbServer || dbClient;
    if (db) {
      const { data, error } = await db
        .from('pravna_praksa')
        .select('sadrzaj')
        .eq('naslov', 'UPRAVNI_SPOROVI_OVERRIDES')
        .maybeSingle();

      if (!error && data?.sadrzaj) {
        const dbOverrides = JSON.parse(data.sadrzaj);
        cachedDbOverrides = dbOverrides;
        lastDbFetchTime = now;
        return { ...fileOverrides, ...dbOverrides };
      }
    }
  } catch (err) {
    console.warn('Greška pri dohvaćanju sporovi overrides iz Supabase:', err);
  }

  return fileOverrides;
}

export async function saveSporOverrideAsync(
  identifier: string,
  updates: SporOverride
): Promise<Record<string, SporOverride>> {
  const current = await getSporoviOverridesAsync();
  current[identifier] = {
    ...(current[identifier] || {}),
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  // 1. Spremi u Supabase
  try {
    const db = dbServer || dbClient;
    if (db) {
      const sadrzaj = JSON.stringify(current, null, 2);
      const { data: existing } = await db
        .from('pravna_praksa')
        .select('id')
        .eq('naslov', 'UPRAVNI_SPOROVI_OVERRIDES')
        .maybeSingle();

      if (existing?.id) {
        await db
          .from('pravna_praksa')
          .update({ sadrzaj, kategorija: 'SYSTEM_OVERRIDES' })
          .eq('id', existing.id);
      } else {
        await db
          .from('pravna_praksa')
          .insert({
            naslov: 'UPRAVNI_SPOROVI_OVERRIDES',
            kategorija: 'SYSTEM_OVERRIDES',
            sadrzaj,
          });
      }
    }
  } catch (dbErr) {
    console.error('Greška pri spremanju sporovi overrides u Supabase:', dbErr);
  }

  // 2. Spremi u lokalnu datoteku (ako je filesystem read-write, npr. lokalni dev)
  try {
    const dir = path.dirname(SPOROVI_OVERRIDES_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SPOROVI_OVERRIDES_PATH, JSON.stringify(current, null, 2), 'utf8');
  } catch {
    // Na Vercelu je filesystem read-only (EROFS), što je normalno i ignoriramo
  }

  cachedDbOverrides = current;
  lastDbFetchTime = Date.now();
  return current;
}

export function getSporoviOverrides(): Record<string, SporOverride> {
  const file = getSporoviOverridesFromFile();
  if (cachedDbOverrides) {
    return { ...file, ...cachedDbOverrides };
  }
  return file;
}

export function saveSporOverride(identifier: string, updates: SporOverride): void {
  const overrides = getSporoviOverrides();
  overrides[identifier] = {
    ...(overrides[identifier] || {}),
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  try {
    const dir = path.dirname(SPOROVI_OVERRIDES_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SPOROVI_OVERRIDES_PATH, JSON.stringify(overrides, null, 2), 'utf8');
  } catch {
    // Ignore read-only fs error on Vercel
  }
}

export const SPOROVI_CUSTOM_PATH = path.join(process.cwd(), 'data', 'upravni-sporovi-custom.json');

export function getCustomSporoviFromFile(): UpravniSpor[] {
  if (fs.existsSync(SPOROVI_CUSTOM_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(SPOROVI_CUSTOM_PATH, 'utf8'));
    } catch {
      return [];
    }
  }
  return [];
}

let cachedCustomSporovi: UpravniSpor[] | null = null;
let lastCustomFetchTime = 0;

export async function getCustomSporoviAsync(): Promise<UpravniSpor[]> {
  const fileSporovi = getCustomSporoviFromFile();
  const now = Date.now();
  if (cachedCustomSporovi && now - lastCustomFetchTime < 5000) {
    const map = new Map<string, UpravniSpor>();
    fileSporovi.forEach((s) => map.set(s.poslovniBroj || s.id, s));
    cachedCustomSporovi.forEach((s) => map.set(s.poslovniBroj || s.id, s));
    return Array.from(map.values());
  }

  try {
    const db = dbServer || dbClient;
    if (db) {
      const { data, error } = await db
        .from('pravna_praksa')
        .select('sadrzaj')
        .eq('naslov', 'UPRAVNI_SPOROVI_CUSTOM')
        .maybeSingle();

      if (!error && data?.sadrzaj) {
        const dbSporovi: UpravniSpor[] = JSON.parse(data.sadrzaj);
        cachedCustomSporovi = dbSporovi;
        lastCustomFetchTime = now;
        const map = new Map<string, UpravniSpor>();
        fileSporovi.forEach((s) => map.set(s.poslovniBroj || s.id, s));
        dbSporovi.forEach((s) => map.set(s.poslovniBroj || s.id, s));
        return Array.from(map.values());
      }
    }
  } catch (err) {
    console.warn('Greška pri dohvaćanju custom sporova iz Supabase:', err);
  }

  return fileSporovi;
}

export async function saveCustomSporAsync(newOrUpdated: UpravniSpor): Promise<UpravniSpor[]> {
  const current = await getCustomSporoviAsync();
  const existingIdx = current.findIndex(
    (s) =>
      (newOrUpdated.poslovniBroj && s.poslovniBroj === newOrUpdated.poslovniBroj) ||
      s.id === newOrUpdated.id
  );

  let updatedList: UpravniSpor[];
  if (existingIdx >= 0) {
    updatedList = [...current];
    updatedList[existingIdx] = { ...updatedList[existingIdx], ...newOrUpdated };
  } else {
    updatedList = [newOrUpdated, ...current];
  }

  // 1. Spremi u Supabase
  try {
    const db = dbServer || dbClient;
    if (db) {
      const sadrzaj = JSON.stringify(updatedList, null, 2);
      const { data: existing } = await db
        .from('pravna_praksa')
        .select('id')
        .eq('naslov', 'UPRAVNI_SPOROVI_CUSTOM')
        .maybeSingle();

      if (existing?.id) {
        await db
          .from('pravna_praksa')
          .update({ sadrzaj, kategorija: 'SYSTEM_CUSTOM_SPOROVI' })
          .eq('id', existing.id);
      } else {
        await db
          .from('pravna_praksa')
          .insert({
            naslov: 'UPRAVNI_SPOROVI_CUSTOM',
            kategorija: 'SYSTEM_CUSTOM_SPOROVI',
            sadrzaj,
          });
      }
    }
  } catch (dbErr) {
    console.error('Greška pri spremanju custom sporova u Supabase:', dbErr);
  }

  // 2. Sigurno spremi lokalno ako filesystem dopušta
  try {
    const dir = path.dirname(SPOROVI_CUSTOM_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SPOROVI_CUSTOM_PATH, JSON.stringify(updatedList, null, 2), 'utf8');
  } catch {
    // Ignoriraj EROFS na Vercelu
  }

  cachedCustomSporovi = updatedList;
  lastCustomFetchTime = Date.now();
  return updatedList;
}

export function applySporOverrides(spor: UpravniSpor, overrides: Record<string, SporOverride>): UpravniSpor {
  const key = spor.poslovniBroj || spor.id;
  let ov =
    overrides[key] ||
    (spor.poslovniBroj ? overrides[spor.poslovniBroj] : undefined) ||
    (spor.poslovniBroj ? overrides[spor.poslovniBroj.trim()] : undefined) ||
    (spor.id ? overrides[spor.id] : undefined);

  if (!ov && spor.poslovniBroj) {
    const pbLower = spor.poslovniBroj.toLowerCase().trim();
    for (const [k, v] of Object.entries(overrides)) {
      if (k.toLowerCase().trim() === pbLower) {
        ov = v;
        break;
      }
    }
  }

  if (!ov) return spor;

  if (ov.isDismissed) {
    return {
      ...spor,
      isDismissed: true,
      dismissedReason: ov.dismissedReason || 'Uklonjeno iz aktivnih sporova',
      hitnost: 'rijeseno',
      danaDoRoka: null,
      rokDatum: null,
      rokDatumObj: null,
      rokVrsta: 'nema',
      fazaOpis: ov.dismissedReason ? `Uklonjeno: ${ov.dismissedReason}` : 'Uklonjeno iz aktivnih sporova',
      hasManualOverride: true,
    };
  }

  const updatedBase: UpravniSpor = {
    ...spor,
    oib: ov.oib !== undefined ? ov.oib : spor.oib,
    aktUpIiPoPresudi: ov.aktUpIiPoPresudi !== undefined ? ov.aktUpIiPoPresudi : spor.aktUpIiPoPresudi,
    odgovorNaTuzbu: ov.odgovorNaTuzbu !== undefined ? ov.odgovorNaTuzbu : spor.odgovorNaTuzbu,
    presudaTroskovi: ov.presudaTroskovi !== undefined ? ov.presudaTroskovi : spor.presudaTroskovi,
    datumZapPresude: ov.datumZapPresude !== undefined ? ov.datumZapPresude : spor.datumZapPresude,
    zalbaPresuda: ov.zalbaPresuda !== undefined ? ov.zalbaPresuda : spor.zalbaPresuda,
    visokiUpravniSud: ov.visokiUpravniSud !== undefined ? ov.visokiUpravniSud : spor.visokiUpravniSud,
    rjesavatelj: ov.rjesavatelj !== undefined ? ov.rjesavatelj : spor.rjesavatelj,
    vrijednostNapomena: ov.vrijednostNapomena !== undefined ? ov.vrijednostNapomena : spor.vrijednostNapomena,
    upIiRjesenje: ov.upIiRjesenje !== undefined ? ov.upIiRjesenje : spor.upIiRjesenje,
    predmet: ov.predmet !== undefined ? ov.predmet : spor.predmet,
    isSutnjaUprave: ov.isSutnjaUprave !== undefined ? ov.isSutnjaUprave : spor.isSutnjaUprave,
    manualSutnjaOverride: ov.isSutnjaUprave !== undefined ? ov.isSutnjaUprave : spor.manualSutnjaOverride,
    hasManualOverride: true,
  };

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const troskoviInfo = parseTroskoviInfo(
    updatedBase.presudaTroskovi,
    updatedBase.aktUpIiPoPresudi,
    updatedBase.zalbaPresuda,
    updatedBase.vrijednostNapomena,
    updatedBase.datumZapPresude,
    today,
    spor.troskoviInfo?.bojaOznake ? { M: spor.troskoviInfo.bojaOznake } : undefined
  );

  return enrichSporCalculations({ ...updatedBase, troskoviInfo }, today);
}

const MONTHS_HR: Record<string, number> = {
  siječnja: 0,
  sij: 0,
  veljače: 1,
  velj: 1,
  ožujka: 2,
  ožu: 2,
  travnja: 3,
  tra: 3,
  svibnja: 4,
  svi: 4,
  lipnja: 5,
  lip: 5,
  srpnja: 6,
  srp: 6,
  kolovoza: 7,
  kol: 7,
  rujna: 8,
  ruj: 8,
  listopada: 9,
  lis: 9,
  studenoga: 10,
  studenog: 10,
  stu: 10,
  prosinca: 11,
  pro: 11,
};

export function parseCroatianDate(str: string): Date | null {
  if (!str) return null;
  const s = str.trim().toLowerCase();

  // Pattern: DD.MM.YYYY. or DD.MM.YY.
  const dmy = s.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,5})\.?/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10) - 1;
    let year = parseInt(dmy[3], 10);
    if (year === 20226) year = 2026;
    else if (year < 100) year += 2000;
    if (year >= 2000 && year <= 2040 && month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return new Date(year, month, day);
    }
  }

  // Pattern: DD. [mjesec] YYYY.
  for (const [mName, mIdx] of Object.entries(MONTHS_HR)) {
    if (s.includes(mName)) {
      const match = s.match(new RegExp(`(\\d{1,2})\\.?\\s*${mName}\\s*(\\d{4})\\.?`));
      if (match) {
        return new Date(parseInt(match[2], 10), mIdx, parseInt(match[1], 10));
      }
    }
  }

  return null;
}

export function extractDeadline(text: string): { deadlineDate: Date | null; deadlineStr: string | null } {
  if (!text) return { deadlineDate: null, deadlineStr: null };

  // Look for "rok DD.MM.YYYY", "rok za odgovor (na žalbu) DD.MM.YYYY" or "do DD.MM.YYYY"
  const patterns = [
    /(?:rok(?:\s+za\s+[^0-9\r\n]{1,40})?|do)\s+(\d{1,2}\.\d{1,2}\.\d{2,4}\.?)/i,
    /rok(?:\s+za\s+[^0-9\r\n]{1,40})?\s+(\d{1,2}\.\s*[a-žčćđš]+\s*\d{4}\.?)/i,
  ];

  for (const p of patterns) {
    const m = text.match(p);
    if (m) {
      const d = parseCroatianDate(m[1]);
      if (d) return { deadlineDate: d, deadlineStr: m[1].trim() };
    }
  }

  // Fallback: any date in text
  const anyDateMatch = text.match(/(\d{1,2}\.\d{1,2}\.\d{2,4}\.?)/);
  const anyD = parseCroatianDate(anyDateMatch ? anyDateMatch[1] : text);
  if (anyD) return { deadlineDate: anyD, deadlineStr: anyDateMatch ? anyDateMatch[1].trim() : text.trim() };

  return { deadlineDate: null, deadlineStr: null };
}

export function extractCostAmount(text: string): string | undefined {
  if (!text) return undefined;

  // 1. Iznos praćen valutom: npr. "2.812,5 kn", "331,8 EUR", "1250 eur", "10.156,25kn", "1.250,00 kn", "750,00 EUR"
  const m1 = text.match(
    /(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:EUR|eur|€|eura|kn|kuna)\b/i
  );
  if (m1) return m1[0].trim();

  // 2. Iznos praćen riječju "troškovi" ili "trošak": npr. "3.125,00 troškovi"
  const m2 = text.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:troš|tros)/i);
  if (m2) {
    const val = m2[1].trim();
    const curr = text.toLowerCase().includes('eur') ? ' EUR' : ' kn';
    return `${val}${curr}`;
  }

  // 3. Iznos praćen riječju "nalog": npr. "2812,5 nalog" ili "1250 - nalog"
  const m3 = text.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:-\s*)?nalog/i);
  if (m3) {
    const val = m3[1].trim();
    const num = parseFloat(val.replace(/\./g, '').replace(',', '.'));
    const curr = text.toLowerCase().includes('eur') || num <= 2000 ? ' EUR' : ' kn';
    return `${val}${curr}`;
  }

  // 4. Standardni iznosi troškova u praksi (1250, 2500, 3750, 625, 1875 u eurima; 3125, 6250 u kunama)
  const m4 = text.match(/\b(1250|2500|3750|625|1875)\b/);
  if (m4) return `${m4[1]} EUR`;

  const m5 = text.match(/\b(3125|6250)\b/);
  if (m5) return `${m5[1]} kn`;

  return undefined;
}

export function parseTroskoviInfo(
  presuda: string,
  aktPoPresudi: string,
  zalba: string,
  napomena: string,
  datumZapPresudeStr: string,
  today: Date,
  cellColors?: { J?: string; L?: string; M?: string; O?: string }
): TroskoviInfo {
  const combined = `${napomena} ${aktPoPresudi} ${zalba} ${presuda}`.trim();
  const lower = combined.toLowerCase();

  // 1. Ako u polju Razno / Napomena nije ništa upisano i nema spomena troškova u ostalim poljima:
  // NEMA TROŠKOVA (zelena boja je korisnikova oznaka pozitivnog ishoda spora za ministarstvo!)
  if (!napomena && !lower.includes('trošak') && !lower.includes('troškov') && !lower.includes('nalog')) {
    return {
      imaTroskova: false,
      status: 'nema_troskova',
      hitnost: 'nema',
      opis: 'Nema dosuđenih troškova spora',
    };
  }

  // 2. Eksplicitno navedeno da nema troškova ili je zahtjev odbijen
  if (
    lower.includes('nema troškova') ||
    lower.includes('nema troskova') ||
    lower.includes('nema dosuđenih troškova') ||
    lower.includes('nema dosudenih troskova') ||
    lower.includes('bez troškova') ||
    lower.includes('odbijen zahtjev za troškove') ||
    lower.includes('odbijen zahtjev tužitelja za troškove') ||
    lower.includes('odbija se zahtjev za troškove') ||
    lower.includes('odbijeni troškovi') ||
    lower.includes('odbijen trošak')
  ) {
    return {
      imaTroskova: false,
      status: 'nema_troskova',
      hitnost: 'nema',
      opis: 'Nema dosuđenih troškova spora',
    };
  }

  // 3. Mjesečne naknade (npr. "309,89 kn/mj.", "2.862,50/mjesečno" - to je vodni doprinos, a ne trošak spora)
  if ((napomena.includes('/mj') || napomena.includes('mjesečno')) && !lower.includes('troš')) {
    return {
      imaTroskova: false,
      status: 'nema_troskova',
      hitnost: 'nema',
      opis: 'Nema dosuđenih troškova spora',
    };
  }

  // 4. Pronađi točan iznos troška (ignoriraj brojčane oznake unutar KLASA / URBROJ)
  const sanitizedForCost = combined
    .replace(/KLASA:\s*UP\/I{1,2}-[\dA-Za-z\/-]+/gi, ' ')
    .replace(/URBROJ:\s*[\dA-Za-z\/-]+/gi, ' ')
    .replace(/UP\/I{1,2}-[\dA-Za-z\/-]+/gi, ' ');
  const iznos = extractCostAmount(sanitizedForCost);
  const hasCostWord = lower.includes('trošak') || lower.includes('troškov') || lower.includes('nalog');

  // Ako nema ni iznosa ni riječi trošak/nalog u tekstu: NEMA TROŠKOVA
  // (nema veze što je neko polje obojano u zeleno ili drugu boju!)
  if (!iznos && !hasCostWord) {
    return {
      imaTroskova: false,
      status: 'nema_troskova',
      hitnost: 'nema',
      opis: 'Nema dosuđenih troškova spora',
    };
  }

  // Preskoči čiste vrijednosti predmeta (npr. 335.228.00 kn) ako se ne spominje trošak
  if (!hasCostWord && !/eur|€|\b(?:1250|2500|3750|625|1875)\b/i.test(sanitizedForCost)) {
    return {
      imaTroskova: false,
      status: 'nema_troskova',
      hitnost: 'nema',
      opis: 'Nema dosuđenih troškova spora',
    };
  }

  // Status plaćanja:
  // Korisnik je tražio:
  // "distinkcija između plaćeno (zeleno) i nalog poslan (smeđe), htio bih da to sve bude zeleno označeno, možemo to nazvati nalog poslan xy datuma - plaćeno"
  const isPaid = lower.includes('plaćeno') || lower.includes('placeno') || lower.includes('podmireno');
  const hasNalog = lower.includes('nalog') || (cellColors && cellColors.O === 'smedje');
  const isYellow =
    (cellColors && (cellColors.O === 'zuto' || cellColors.L === 'zuto' || cellColors.M === 'zuto')) ||
    (lower.includes('rok') && !isPaid && !hasNalog);

  let status: TroskoviInfo['status'] = 'neplaceno';
  let bojaOznake: TroskoviInfo['bojaOznake'] = 'zuto';

  if (isPaid || hasNalog || (cellColors && cellColors.O === 'zeleno')) {
    status = isPaid ? 'placeno' : 'poslan_nalog';
    bojaOznake = 'zeleno'; // Sve riješeno označavamo zelenom bojom prema korisnikovom zahtjevu
  } else if (isYellow) {
    status = 'neplaceno';
    bojaOznake = 'zuto';
  }

  const nalogMatch = combined.match(/nalog\s+(\d{1,2}\.\d{1,2}\.(?:\d{2,4})?\.?)/i);
  const nalogDatum = nalogMatch ? nalogMatch[1] : undefined;

  let rokDate: Date | null = null;
  let rokStr: string | null = null;
  let opis = iznos ? `Dosuđeni troškovi: ${iznos}` : 'Dosuđeni troškovi spora';

  // Provjeri eksplicitni rok u tekstu (npr. "rok 15.10.2026." ili "do 21.11.2024.")
  const explicitDeadline = extractDeadline(combined);
  if (explicitDeadline.deadlineDate) {
    rokDate = explicitDeadline.deadlineDate;
    rokStr = explicitDeadline.deadlineStr;
    opis += ` (rok: ${rokStr})`;
  } else if (datumZapPresudeStr && !isPaid && !hasNalog) {
    const zapDate = parseCroatianDate(datumZapPresudeStr);
    if (zapDate) {
      const target = new Date(zapDate.getTime() + 30 * 24 * 60 * 60 * 1000);
      rokDate = target;
      rokStr = `${rokDate.getDate()}.${rokDate.getMonth() + 1}.${rokDate.getFullYear()}.`;
      opis += ` (rok cca ${rokStr})`;
    }
  }

  let danaDoRoka: number | null = null;
  let hitnost: TroskoviInfo['hitnost'] = 'nema';

  if (isPaid || hasNalog) {
    hitnost = 'rijeseno';
    if (nalogDatum) {
      opis = `${iznos ? `${iznos} — ` : ''}Nalog poslan ${nalogDatum} - plaćeno`;
    } else if (hasNalog) {
      opis = `${iznos ? `${iznos} — ` : ''}Nalog poslan - plaćeno`;
    } else {
      opis = `${iznos ? `${iznos} — ` : ''}Plaćeno`;
    }
  } else if (rokDate) {
    const target = new Date(rokDate);
    target.setHours(0, 0, 0, 0);
    const diffMs = target.getTime() - today.getTime();
    danaDoRoka = Math.round(diffMs / (1000 * 60 * 60 * 24));

    if (danaDoRoka < 0) hitnost = 'isteklo';
    else if (danaDoRoka === 0) hitnost = 'danas';
    else if (danaDoRoka <= 5) hitnost = 'kriticno';
    else if (danaDoRoka <= 15) hitnost = 'hitno';
    else hitnost = 'u_roku';
  }

  // Prepoznaj stupac izvora
  let izvorPolje: string | undefined;
  if (napomena) izvorPolje = 'Stupac O (Razno / Napomena)';
  else if (aktPoPresudi) izvorPolje = 'Stupac L (Akt UP/II)';
  else if (zalba) izvorPolje = 'Stupac M (Žalba)';
  else if (presuda) izvorPolje = 'Stupac J (Presuda)';

  return {
    imaTroskova: true,
    iznos,
    status,
    rokPlacanja: rokStr || undefined,
    rokPlacanjaDate: rokDate ? rokDate.toISOString() : undefined,
    danaDoRoka,
    hitnost,
    opis,
    bojaOznake,
    nalogDatum,
    izvorPolje,
  };
}

export function isAktDone(aktText?: string, presudaText?: string): boolean {
  if (!aktText && !presudaText) return false;
  const l = (aktText || '').toLowerCase().trim();
  const p = (presudaText || '').toLowerCase().trim();

  if (p.includes('obustavljen postupak') || p.includes('obustava')) {
    return true; // sud obustavio postupak
  }

  if (!l) return false;

  const isOnlyRokOrWaiting =
    (l.startsWith('rok') || l.includes('rok do') || l.includes('čeka se spis') || l.includes('ceka se spis')) &&
    !l.includes('doneseno') &&
    !l.includes('izrađen') &&
    !l.includes('izraden') &&
    !l.includes('poslan') &&
    !l.includes('otpremljen') &&
    !l.includes('klasa:') &&
    !l.includes('urbroj:') &&
    !l.includes('rješenje') &&
    !l.includes('rjesenje') &&
    !l.includes('dopis');
  if (isOnlyRokOrWaiting) return false;

  return (
    l.includes('doneseno') ||
    l.includes('donesen') ||
    l.includes('izrađen') ||
    l.includes('izraden') ||
    l.includes('poslan') ||
    l.includes('otpremljen') ||
    l.includes('vraćen hv') ||
    l.includes('vracen hv') ||
    l.includes('prema hv') ||
    l.includes('prosl') ||
    l.includes('dopis') ||
    l.includes('rješenje') ||
    l.includes('rjesenje') ||
    l.includes('zaključak') ||
    l.includes('zakljucak') ||
    l.includes('klasa:') ||
    l.includes('urbroj:') ||
    l.includes('isn ') ||
    l.includes(' isn') ||
    l.includes('up/ii') ||
    /^\d{1,2}\.\d{1,2}\.\d{2,4}\.?$/.test(l) ||
    /\b\d{1,2}\.\d{1,2}\.\d{2,4}\.?\s+(ig|dm|is|kp)\b/i.test(l)
  );
}

/**
 * Provjerava je li sud poništio i prvostupanjsko (I. / UP/I / HV) i drugostupanjsko (II. / UP/II) rješenje.
 * U toj situaciji Ministarstvo nema obvezu donošenja drugostupanjskog rješenja,
 * već je dužno dopisom vratiti predmet na prvi stupanj radi postupanja sukladno presudi.
 */
export function isBothInstancesAnnulled(
  presuda?: string,
  datumZapPresude?: string,
  visokiUpravniSud?: string
): boolean {
  const combinedLower = `${presuda || ''} ${datumZapPresude || ''}`
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  if (combinedLower) {
    const hasAnnulmentContext =
      /poni[sš]t/.test(combinedLower) ||
      /prvostup\w*.*drugostup\w*|drugostup\w*.*prvostup\w*/.test(combinedLower);

    if (hasAnnulmentContext) {
      if (/prvostup\w*.*drugostup\w*|drugostup\w*.*prvostup\w*/.test(combinedLower)) return true;
      if (/sud\s+poni[sš]tio\s+i\s+prvostup/.test(combinedLower)) return true;
      if (/(?:up\/?ii\s+i\s+up\/?i|up\/?i\s+i\s+up\/?ii)/.test(combinedLower)) return true;
      if (/poni[sš]ten[oa]?\s+(?:up\/?ii|drugostup\w*)\b.*\b(?:i|te)\s+(?:i\.?\s*(?:stup\w*\s*)?rje|up\/?i\b|prvostup)/.test(combinedLower)) return true;
      if (/poni[sš]ten[oa]?\s+i\.?\s+i\s+(?:dijelom\s+)?ii\.?(?:\s|$|[-–,])/.test(combinedLower)) return true;
    }
  }

  const vusLower = (visokiUpravniSud || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (
    vusLower &&
    /poni[sš]t/.test(vusLower) &&
    /ministarstva\s+i\s+(?:hv|hrvatskih\s+voda|grad)/.test(vusLower)
  ) {
    return true;
  }

  return false;
}

export function isDutyToIssueAct(
  presuda?: string,
  isSutnjaUprave?: boolean,
  aktPoPresudi?: string,
  datumZapPresude?: string,
  visokiUpravniSud?: string
): boolean {
  if (isBothInstancesAnnulled(presuda, datumZapPresude, visokiUpravniSud)) {
    return false;
  }

  const pLower = (presuda || '').toLowerCase();
  const aLower = (aktPoPresudi || '').toLowerCase();

  if (aLower.includes('rok') || aLower.includes('čeka se spis') || aLower.includes('ceka se spis')) {
    return true;
  }

  if (
    pLower.includes('naloženo') ||
    pLower.includes('nalozeno') ||
    pLower.includes('donijeti rješenje') ||
    pLower.includes('donijeti rjesenje') ||
    pLower.includes('odlučiti o žalbi') ||
    pLower.includes('odluciti o zalbi') ||
    pLower.includes('poništeno') ||
    pLower.includes('ponisteno') ||
    pLower.includes('poništava') ||
    pLower.includes('ponistava') ||
    pLower.includes('usvojen') ||
    pLower.includes('uvažen') ||
    pLower.includes('uvazen') ||
    pLower.includes('vraćen na ponov') ||
    pLower.includes('vracen na ponov')
  ) {
    return true;
  }

  return false;
}

/**
 * Provjerava je li protiv prvostupanjske presude upravnog suda izjavljena žalba Visokom upravnom sudu RH (VUSRH).
 */
export function hasFiledZalbaNaPresudu(zalbaPresuda?: string, visokiUpravniSud?: string): boolean {
  const z = (zalbaPresuda || '').trim().toLowerCase();
  const v = (visokiUpravniSud || '').trim().toLowerCase();

  const negativeValues = new Set([
    '',
    'ne',
    'nema',
    '-',
    '—',
    'nije podnesena',
    'nije izjavljena',
    'nije dopuštena',
    'nije dopustena',
    'bez žalbe',
    'bez zalbe',
    'pravomoćno',
    'pravomocno',
  ]);

  if (
    z &&
    !negativeValues.has(z) &&
    !/^(?:ne\b|nema\s+[žz]alb|nije\s+(?:podnesena|izjavljena|ulo[žz]ena|dopu[šs]tena)|bez\s+[žz]alb|pravomo[cć]no)/i.test(z)
  ) {
    return true;
  }

  if (v && !negativeValues.has(v) && !/^(?:ne\b|nema\b|nije\b)/i.test(v)) {
    return true;
  }

  return false;
}

/**
 * Provjerava je li Visoki upravni sud RH (VUSRH) već donio odluku u žalbenom postupku.
 */
export function hasVusrhDecision(visokiUpravniSud?: string): boolean {
  const v = (visokiUpravniSud || '').trim().toLowerCase();
  if (!v || v === 'ne' || v === '-' || v === '—' || v === 'nema') return false;

  return /potvr[đd]|poni[sš]t|odbij|odba[cč]|uva[zž]|usvoj|preina[cč]|obustav|vra[cć]en|odluka\s+vusrh|presuda\s+vusrh|rje[sš]enje\s+vusrh|pravomo[cć]/i.test(
    v
  );
}

/**
 * Provjerava je li odgovor na žalbu (VUSRH) već podnesen ili nije potreban.
 */
export function isOdgovorNaZalbuDone(zalbaPresuda?: string, visokiUpravniSud?: string): boolean {
  const combined = `${zalbaPresuda || ''} ${visokiUpravniSud || ''}`.toLowerCase();
  return /odgovor\s+(?:na\s+[zž]albu\s+)?(?:poslan|predan|otpremljen|dostavljen|u\s+kp|izra[đd]en)|poslan\s+odgovor|predan\s+odgovor|odgovoreno|nije\s+potreban\s+odgovor|bez\s+odgovora|ministarstvo\s+(?:izjavilo|podnijelo|ulo[zž]ilo)\s+[zž]albu/i.test(
    combined
  );
}

/**
 * Provjerava postoji li aktivan rok za podnošenje odgovora na žalbu (VUSRH).
 */
export function needsOdgovorNaZalbu(
  isPredVusrh: boolean,
  zalbaPresuda?: string,
  visokiUpravniSud?: string
): boolean {
  if (!isPredVusrh) return false;
  if (isOdgovorNaZalbuDone(zalbaPresuda, visokiUpravniSud)) return false;
  const combined = `${zalbaPresuda || ''} ${visokiUpravniSud || ''}`.toLowerCase();
  return (
    /\brok\b|\bdo\s+\d{1,2}\.\d{1,2}\.\d{2,4}/i.test(combined) ||
    /odgovor\s+na\s+[zž]albu|[čc]eka\s+odgovor/i.test(combined)
  );
}

export function enrichSporCalculations(spor: UpravniSpor, today: Date = new Date()): UpravniSpor {
  const normToday = new Date(today);
  normToday.setHours(0, 0, 0, 0);

  const presuda = (spor.presudaTroskovi || '').trim();
  const aktPoPresudi = (spor.aktUpIiPoPresudi || '').trim();
  const odgovor = (spor.odgovorNaTuzbu || '').trim();
  const datumZapPresude = (spor.datumZapPresude || '').trim();
  const tuziteljRaw = (spor.tuzitelj || '').trim();
  const upIi = (spor.upIiRjesenje || '').trim();
  const predmet = (spor.predmet || '').trim();
  const zalbaPresuda = (spor.zalbaPresuda || '').trim();
  const visokiUpravniSud = (spor.visokiUpravniSud || '').trim();
  const napomena = (spor.vrijednostNapomena || '').trim();
  const ponistenoPrvoIDrugo = isBothInstancesAnnulled(presuda, datumZapPresude, visokiUpravniSud);

  if (spor.isDismissed) {
    return {
      ...spor,
      hasZalbaNaPresudu: false,
      isVusrhOdluceno: false,
      isPredVusrh: false,
      cekaOdgovorNaZalbu: false,
      isPonistenoPrvoIDrugo: ponistenoPrvoIDrugo,
      cekaAktPoPresudi: false,
      hitnost: 'rijeseno',
      danaDoRoka: null,
      rokDatum: null,
      rokDatumObj: null,
      rokVrsta: 'nema',
      fazaOpis: spor.dismissedReason ? `Uklonjeno: ${spor.dismissedReason}` : 'Uklonjeno iz aktivnih sporova',
    };
  }

  const autoIsSutnja =
    Boolean(spor.isSutnjaUprave) ||
    detectIsSutnjaText(upIi) ||
    detectIsSutnjaText(tuziteljRaw) ||
    detectIsSutnjaText(predmet) ||
    detectIsSutnjaText(napomena);

  const isSutnja =
    spor.manualSutnjaOverride !== undefined ? spor.manualSutnjaOverride : autoIsSutnja;

  const hasZalba = hasFiledZalbaNaPresudu(zalbaPresuda, visokiUpravniSud);
  const vusrhOdluceno = hasVusrhDecision(visokiUpravniSud);
  const isPresudeno = !!(
    presuda ||
    datumZapPresude ||
    vusrhOdluceno ||
    hasZalba ||
    (aktPoPresudi && isAktDone(aktPoPresudi, presuda))
  );
  const isPredVusrh = hasZalba && !vusrhOdluceno;
  const cekaOdgovorNaZalbu = needsOdgovorNaZalbu(isPredVusrh, zalbaPresuda, visokiUpravniSud);

  const isOdgovoreno =
    odgovor.toLowerCase().includes('odgovor') ||
    odgovor.toLowerCase().includes('poslan') ||
    odgovor.toLowerCase().includes('odg.') ||
    odgovor.toLowerCase().includes('kp');

  const aktDone = isAktDone(aktPoPresudi, presuda);
  const dutyToIssueAct = isDutyToIssueAct(presuda, isSutnja, aktPoPresudi, datumZapPresude, visokiUpravniSud);
  const cekaAktPoPresudi = isPresudeno && !ponistenoPrvoIDrugo && dutyToIssueAct && !aktDone;

  let rokDatumObj: Date | null = null;
  let rokDatumStr: string | null = null;
  let rokVrsta: UpravniSpor['rokVrsta'] = 'nema';
  let fazaOpis = 'Čeka se odgovor na tužbu';

  if (cekaAktPoPresudi) {
    rokVrsta = 'akt_po_presudi';
    const actDeadline = extractDeadline(aktPoPresudi);
    if (actDeadline.deadlineDate) {
      rokDatumObj = actDeadline.deadlineDate;
      rokDatumStr = actDeadline.deadlineStr;
    } else if (datumZapPresude) {
      const zapDate = parseCroatianDate(datumZapPresude);
      if (zapDate) {
        const pLower = presuda.toLowerCase();
        const days = pLower.includes('30 dana') || pLower.includes('30 d') ? 30 : 60;
        const target = new Date(zapDate.getTime() + days * 24 * 60 * 60 * 1000);
        rokDatumObj = target;
        rokDatumStr = `${target.getDate()}.${target.getMonth() + 1}.${target.getFullYear()}.`;
      }
    }

    fazaOpis = `Donošenje drugostupanjskog rješenja po presudi (${aktPoPresudi || (rokDatumStr ? `rok ${rokDatumStr}` : 'rok 60 dana')})`;
  } else if (isPredVusrh) {
    if (cekaOdgovorNaZalbu) {
      rokVrsta = 'odgovor_na_zalbu';
      const zDeadline = extractDeadline(`${zalbaPresuda} ${visokiUpravniSud}`);
      if (zDeadline.deadlineDate) {
        rokDatumObj = zDeadline.deadlineDate;
        rokDatumStr = zDeadline.deadlineStr;
      }
      fazaOpis = rokDatumStr
        ? `Žalba pred VUSRH — čeka se odgovor na žalbu (rok: ${rokDatumStr})`
        : 'Žalba pred VUSRH — čeka se odgovor na žalbu';
    } else {
      const vusDetail =
        visokiUpravniSud ||
        (zalbaPresuda && zalbaPresuda.toLowerCase() !== 'da' ? zalbaPresuda : '');
      fazaOpis = vusDetail
        ? `Pred VUSRH (žalbeni postupak u tijeku): ${vusDetail}`
        : 'Žalba na presudu — u tijeku pred Visokim upravnim sudom RH';
    }
  } else if (isPresudeno) {
    if (ponistenoPrvoIDrugo) {
      const vracenSpis =
        aktDone ||
        napomena.toLowerCase().includes('spis vraćen') ||
        napomena.toLowerCase().includes('spis vracen');
      fazaOpis = vracenSpis
        ? `Poništeno I. i II. rješenje — dopisom vraćeno I. stupnju (${aktPoPresudi || napomena})`
        : 'Poništeno I. i II. rješenje — dopisom vratiti spis I. stupnju (nema obveze II. rješenja)';
    } else if (vusrhOdluceno) {
      fazaOpis = aktDone
        ? `Presuđeno (VUSRH: ${visokiUpravniSud}) — Akt donesen: ${aktPoPresudi}`
        : `Presuđeno (VUSRH): ${visokiUpravniSud}`;
    } else {
      fazaOpis = aktDone
        ? `Presuđeno — Akt donesen: ${aktPoPresudi}`
        : `Presuda: ${presuda || 'Presuđeno'}`;
    }
  } else if (isOdgovoreno) {
    fazaOpis = 'Odgovor na tužbu poslan — čeka se odluka suda';
  } else {
    rokVrsta = 'odgovor_na_tuzbu';
    const dInfo = extractDeadline(odgovor);
    rokDatumObj = dInfo.deadlineDate;
    rokDatumStr = dInfo.deadlineStr;
    fazaOpis = dInfo.deadlineStr ? `Čeka se odgovor na tužbu (rok: ${dInfo.deadlineStr})` : 'Čeka se odgovor na tužbu';
  }

  let danaDoRoka: number | null = null;
  let hitnost: UpravniSpor['hitnost'] = 'nepoznato';

  if (cekaAktPoPresudi || cekaOdgovorNaZalbu) {
    if (rokDatumObj) {
      const target = new Date(rokDatumObj);
      target.setHours(0, 0, 0, 0);
      const diffMs = target.getTime() - normToday.getTime();
      danaDoRoka = Math.round(diffMs / (1000 * 60 * 60 * 24));

      if (danaDoRoka < 0) hitnost = 'isteklo';
      else if (danaDoRoka === 0) hitnost = 'danas';
      else if (danaDoRoka <= 3) hitnost = 'kriticno';
      else if (danaDoRoka <= 10) hitnost = 'hitno';
      else hitnost = 'u_roku';
    } else {
      hitnost = 'hitno';
    }
  } else if (isPredVusrh) {
    hitnost = 'rijeseno';
    danaDoRoka = null;
  } else if (isPresudeno) {
    hitnost = 'rijeseno';
    danaDoRoka = null;
  } else if (isOdgovoreno) {
    hitnost = 'rijeseno';
    danaDoRoka = null;
  } else if (rokDatumObj) {
    const target = new Date(rokDatumObj);
    target.setHours(0, 0, 0, 0);
    const diffMs = target.getTime() - normToday.getTime();
    danaDoRoka = Math.round(diffMs / (1000 * 60 * 60 * 24));

    if (danaDoRoka < 0) hitnost = 'isteklo';
    else if (danaDoRoka === 0) hitnost = 'danas';
    else if (danaDoRoka <= 3) hitnost = 'kriticno';
    else if (danaDoRoka <= 10) hitnost = 'hitno';
    else hitnost = 'u_roku';
  }

  let rokOpis: string | undefined;
  if (cekaAktPoPresudi && rokDatumStr) {
    rokOpis = `Donošenje drugostupanjskog rješenja po presudi suda (rok: ${rokDatumStr})`;
  } else if (cekaOdgovorNaZalbu && rokDatumStr) {
    rokOpis = `Odgovor na žalbu Visokom upravnom sudu RH (rok: ${rokDatumStr})`;
  } else if (!isPresudeno && !isOdgovoreno && rokDatumStr) {
    rokOpis = `Odgovor na tužbu sudu (rok: ${rokDatumStr})`;
  }

  // Rekalkulacija troskoviInfo tako da ne ovisi o starom vremenu spremanja cache-a
  let troskoviInfo = spor.troskoviInfo;
  if (troskoviInfo && troskoviInfo.imaTroskova) {
    if (
      troskoviInfo.status === 'poslan_nalog' ||
      troskoviInfo.status === 'placeno' ||
      troskoviInfo.bojaOznake === 'smedje' ||
      troskoviInfo.bojaOznake === 'zeleno'
    ) {
      troskoviInfo = {
        ...troskoviInfo,
        hitnost: 'rijeseno',
        danaDoRoka: null,
      };
    } else if (troskoviInfo.rokPlacanjaDate) {
      const tTarget = new Date(troskoviInfo.rokPlacanjaDate);
      tTarget.setHours(0, 0, 0, 0);
      const tDiffMs = tTarget.getTime() - normToday.getTime();
      const tDana = Math.round(tDiffMs / (1000 * 60 * 60 * 24));
      let tHitnost: TroskoviInfo['hitnost'] = 'u_roku';
      if (tDana < 0) tHitnost = 'isteklo';
      else if (tDana === 0) tHitnost = 'danas';
      else if (tDana <= 5) tHitnost = 'kriticno';
      else if (tDana <= 15) tHitnost = 'hitno';

      troskoviInfo = {
        ...troskoviInfo,
        danaDoRoka: tDana,
        hitnost: tHitnost,
      };
    }
  }

  return {
    ...spor,
    isSutnjaUprave: isSutnja,
    isPresudeno,
    hasZalbaNaPresudu: hasZalba,
    isVusrhOdluceno: vusrhOdluceno,
    isPredVusrh,
    cekaOdgovorNaZalbu,
    isOdgovoreno,
    cekaAktPoPresudi,
    isAktDone: aktDone,
    isPonistenoPrvoIDrugo: ponistenoPrvoIDrugo,
    rokVrsta,
    rokOpis,
    rokDatum: rokDatumStr,
    rokDatumObj: rokDatumObj ? rokDatumObj.toISOString() : null,
    danaDoRoka,
    hitnost,
    fazaOpis,
    troskoviInfo,
  };
}

export function parseExcelSporovi(
  forceRefresh = false,
  providedOverrides?: Record<string, SporOverride>,
  providedCustomSporovi?: UpravniSpor[]
): {
  sporovi: UpravniSpor[];
  lastModified: string;
  source: 'live' | 'cache';
} {
  const cachePath = path.join(process.cwd(), 'data', 'upravni-sporovi-cache.json');
  const tempDir = path.join(process.cwd(), 'data', 'excel_temp');
  const tempZip = path.join(tempDir, 'sporovi.zip');
  const unpackDir = path.join(tempDir, 'unpacked');

  let fileMtime = '';
  let canReadLive = false;

  try {
    if (fs.existsSync(EXCEL_SPOROVI_PATH)) {
      const stat = fs.statSync(EXCEL_SPOROVI_PATH);
      fileMtime = stat.mtime.toISOString();
      canReadLive = true;
    }
  } catch {
    canReadLive = false;
  }

  const overrides = providedOverrides || getSporoviOverrides();
  const customSporovi = providedCustomSporovi || getCustomSporoviFromFile();

  const mergeWithCustom = (baseList: UpravniSpor[]) => {
    if (!customSporovi || customSporovi.length === 0) {
      return baseList.map((s) => applySporOverrides(s, overrides));
    }
    const map = new Map<string, UpravniSpor>();
    const maxBaseRbr = baseList.length > 0 ? Math.max(...baseList.map((s) => s.rbr || 0)) : 350;

    // First custom sporovi so they appear first or override base
    // Osiguraj da custom novouneseni sporovi imaju visok rbr (>= 1000) kako bi pri sortiranju 'Najnoviji prvi' bili na vrhu
    customSporovi.forEach((s, idx) => {
      const fixedRbr = s.rbr && s.rbr > 1 ? Math.max(s.rbr, maxBaseRbr + 1 + idx) : Math.max(1000, maxBaseRbr + 1 + idx);
      const fixedSpor = { ...s, rbr: fixedRbr };
      map.set(fixedSpor.poslovniBroj || fixedSpor.id, fixedSpor);
    });
    baseList.forEach((s) => {
      const key = s.poslovniBroj || s.id;
      if (!map.has(key)) {
        map.set(key, s);
      }
    });
    return Array.from(map.values()).map((s) => applySporOverrides(s, overrides));
  };

  // Use cache if alive and not force refresh
  if (!forceRefresh && fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const sample = cached.sporovi?.find((s: UpravniSpor) => s.tuzitelj?.includes('MORAVICE'));
      const hasModernCosts = sample && sample.troskoviInfo?.bojaOznake;
      if (hasModernCosts && (!canReadLive || cached.fileMtime === fileMtime)) {
        const merged = mergeWithCustom(cached.sporovi || []);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const refreshed = merged.map((s) => enrichSporCalculations(s, today));
        return { sporovi: refreshed, lastModified: cached.fileMtime || new Date().toISOString(), source: 'cache' };
      }
    } catch {
      // continue to parse
    }
  }

  if (!canReadLive && fs.existsSync(cachePath)) {
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const merged = mergeWithCustom(cached.sporovi || []);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const refreshed = merged.map((s) => enrichSporCalculations(s, today));
    return { sporovi: refreshed, lastModified: cached.fileMtime || '', source: 'cache' };
  }

  if (!canReadLive) {
    return { sporovi: mergeWithCustom([]), lastModified: '', source: 'cache' };
  }

  try {
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

    // PowerShell Copy handles OneDrive / Excel open file locks cleanly
    execSync(
      `powershell -NoProfile -Command "Copy-Item -LiteralPath '${EXCEL_SPOROVI_PATH}' -Destination '${tempZip}' -Force; Expand-Archive -LiteralPath '${tempZip}' -DestinationPath '${unpackDir}' -Force"`
    );

    const xlDir = path.join(unpackDir, 'xl');
    const sstXml = fs.readFileSync(path.join(xlDir, 'sharedStrings.xml'), 'utf8');
    const strings: string[] = [];
    for (const m of sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      strings.push([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
    }

    // Parse styles.xml for cell highlight colors (yellow = unpaid cost, brown = sent order to accounting, green = paid)
    const stylesXmlPath = path.join(xlDir, 'styles.xml');
    const cellXfsFills: number[] = [];
    const fillColors: Record<number, 'zuto' | 'smedje' | 'zeleno' | 'crveno' | 'ostalo'> = {};

    if (fs.existsSync(stylesXmlPath)) {
      const stylesXml = fs.readFileSync(stylesXmlPath, 'utf8');
      const fillsMatch = stylesXml.match(/<fills[^>]*>([\s\S]*?)<\/fills>/);
      const rawFills: string[] = [];
      if (fillsMatch) {
        for (const f of fillsMatch[1].matchAll(/<fill>([\s\S]*?)<\/fill>/g)) {
          rawFills.push(f[1]);
        }
      }
      rawFills.forEach((fXml, idx) => {
        if (fXml.includes('FFFFFF00') || fXml.includes('FFFFC000')) {
          fillColors[idx] = 'zuto';
        } else if (
          fXml.includes('theme="9"') ||
          fXml.includes('theme="5"') ||
          fXml.includes('theme="6"') ||
          fXml.includes('theme="7"')
        ) {
          fillColors[idx] = 'smedje';
        } else if (fXml.includes('FF92D050')) {
          fillColors[idx] = 'zeleno';
        } else if (fXml.includes('FFFF0000')) {
          fillColors[idx] = 'crveno';
        } else {
          fillColors[idx] = 'ostalo';
        }
      });

      const cellXfsMatch = stylesXml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/);
      if (cellXfsMatch) {
        for (const x of cellXfsMatch[1].matchAll(/<xf\s+([^>]*)\/?>/g)) {
          const m = x[1].match(/fillId="(\d+)"/);
          cellXfsFills.push(m ? parseInt(m[1], 10) : 0);
        }
      }
    }

    const xml = fs.readFileSync(path.join(xlDir, 'worksheets', 'sheet1.xml'), 'utf8');
    const sporovi: UpravniSpor[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (const rMatch of xml.matchAll(/<row\s+r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
      const rowNum = parseInt(rMatch[1], 10);
      if (rowNum < 5) continue; // headers are on row 4

      const cMatches = rMatch[2].matchAll(/<c\s+([^>]+)>(?:<v>([^<]*)<\/v>)?<\/c>/g);
      const cells: Record<string, string> = {};
      const cellColors: Record<string, 'zuto' | 'smedje' | 'zeleno' | 'crveno' | 'ostalo'> = {};

      for (const c of cMatches) {
        const attrs = c[1];
        const val = c[2];
        const colMatch = attrs.match(/r="([A-Z]+)\d+"/);
        if (!colMatch) continue;
        const col = colMatch[1];
        const sMatch = attrs.match(/s="(\d+)"/);
        const tMatch = attrs.match(/t="([^"]*)"/);

        let text = val;
        if (tMatch && tMatch[1] === 's' && text !== undefined) {
          text = strings[parseInt(text, 10)] || '';
        }
        cells[col] = (text || '').trim();

        if (sMatch) {
          const sIdx = parseInt(sMatch[1], 10);
          const fId = cellXfsFills[sIdx] ?? 0;
          cellColors[col] = fillColors[fId] || 'ostalo';
        }
      }

      const aVal = (cells['A'] || '').trim();
      const bVal = (cells['B'] || '').trim();
      const sud = (cells['C'] || '').trim();
      const poslBroj = (cells['D'] || '').trim();

      // Skip empty or separator rows (e.g. "2026", "2025")
      if (!poslBroj && (!bVal || /^\d{4}$/.test(aVal))) continue;
      if (!poslBroj && !bVal) continue;

      const tuziteljRaw = bVal || aVal;
      if (!tuziteljRaw || /^\d{4}$/.test(tuziteljRaw)) continue;

      let rbr = rowNum - 4;
      if (aVal && /^\d+$/.test(aVal)) {
        rbr = parseInt(aVal, 10);
      }

      // Extract OIB
      const oibMatch = tuziteljRaw.match(/OIB:\s*(\d{11})/i);
      const oib = oibMatch ? oibMatch[1] : undefined;
      const cleanTuzitelj = tuziteljRaw.replace(/\(OIB:.*?\)/i, '').trim();

      const upIi = cells['E'] || '';
      const odgovor = cells['I'] || '';
      const presuda = cells['J'] || '';
      const datumZapPresude = cells['K'] || '';
      const aktPoPresudi = cells['L'] || '';

      const isSutnja =
        upIi.toLowerCase().includes('šutnja') ||
        tuziteljRaw.toLowerCase().includes('šutnja') ||
        (cells['F'] || '').toLowerCase().includes('šutnja');

      const isPresudeno = !!(presuda || datumZapPresude || aktPoPresudi);
      const isOdgovoreno =
        odgovor.toLowerCase().includes('odgovor') ||
        odgovor.toLowerCase().includes('poslan') ||
        odgovor.toLowerCase().includes('odg.') ||
        odgovor.toLowerCase().includes('kp');

      // Check deadline for answer or for post-verdict act
      let rokDatumObj: Date | null = null;
      let rokDatumStr: string | null = null;
      let fazaOpis = 'Čeka se odgovor na tužbu';

      if (isPresudeno) {
        fazaOpis = presuda ? `Presuda: ${presuda}` : 'Presuđeno';
        // Check deadline for act upon judgment (e.g. "rok 13.11.2026")
        if (aktPoPresudi && aktPoPresudi.toLowerCase().includes('rok')) {
          const actDeadline = extractDeadline(aktPoPresudi);
          if (actDeadline.deadlineDate) {
            rokDatumObj = actDeadline.deadlineDate;
            rokDatumStr = actDeadline.deadlineStr;
            fazaOpis = `Donošenje akta po presudi (${aktPoPresudi})`;
          }
        }
      } else if (isOdgovoreno) {
        fazaOpis = 'Odgovor na tužbu poslan — čeka se odluka suda';
      } else {
        const dInfo = extractDeadline(odgovor);
        rokDatumObj = dInfo.deadlineDate;
        rokDatumStr = dInfo.deadlineStr;
      }

      let danaDoRoka: number | null = null;
      let hitnost: UpravniSpor['hitnost'] = 'nepoznato';

      if (isPresudeno && !rokDatumObj) {
        hitnost = 'rijeseno';
      } else if (isOdgovoreno && !rokDatumObj) {
        hitnost = 'rijeseno';
      } else if (rokDatumObj) {
        const target = new Date(rokDatumObj);
        target.setHours(0, 0, 0, 0);
        const diffMs = target.getTime() - today.getTime();
        danaDoRoka = Math.round(diffMs / (1000 * 60 * 60 * 24));

        if (danaDoRoka < 0) hitnost = 'isteklo';
        else if (danaDoRoka === 0) hitnost = 'danas';
        else if (danaDoRoka <= 3) hitnost = 'kriticno';
        else if (danaDoRoka <= 10) hitnost = 'hitno';
        else hitnost = 'u_roku';
      }

      const troskoviInfo = parseTroskoviInfo(
        presuda,
        aktPoPresudi,
        cells['M'] || '',
        cells['O'] || '',
        datumZapPresude,
        today,
        cellColors
      );

      const baseSpor: UpravniSpor = {
        id: `spor-${rowNum}`,
        rbr,
        rowNum,
        tuzitelj: cleanTuzitelj || tuziteljRaw,
        oib,
        sud,
        poslovniBroj: poslBroj,
        upIiRjesenje: upIi,
        predmet: cells['F'] || '',
        rjesavatelj: cells['G'] || '',
        tuzbaPreuzeta: cells['H'] || '',
        odgovorNaTuzbu: odgovor,
        presudaTroskovi: presuda,
        datumZapPresude,
        aktUpIiPoPresudi: aktPoPresudi,
        zalbaPresuda: cells['M'] || '',
        visokiUpravniSud: cells['N'] || '',
        vrijednostNapomena: cells['O'] || '',
        isSutnjaUprave: isSutnja,
        isOdgovoreno,
        isPresudeno,
        rokDatum: rokDatumStr,
        rokDatumObj: rokDatumObj ? rokDatumObj.toISOString() : null,
        danaDoRoka,
        hitnost,
        fazaOpis,
        troskoviInfo,
      };

      sporovi.push(enrichSporCalculations(baseSpor, today));
    }

    const finalSporovi = mergeWithCustom(sporovi);

    // Save to cache safely (wrapped in try-catch so it never fails on read-only environments)
    try {
      const cacheData = {
        fileMtime,
        savedAt: new Date().toISOString(),
        count: finalSporovi.length,
        sporovi: finalSporovi,
      };
      fs.writeFileSync(cachePath, JSON.stringify(cacheData, null, 2), 'utf8');
    } catch {
      // Ignoriraj EROFS na poslužitelju
    }

    return { sporovi: finalSporovi, lastModified: fileMtime, source: 'live' };
  } catch (err) {
    console.error('Error parsing live Excel sporovi:', err);
    if (fs.existsSync(cachePath)) {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const merged = mergeWithCustom(cached.sporovi || []);
      return { sporovi: merged, lastModified: cached.fileMtime || '', source: 'cache' };
    }
    return { sporovi: mergeWithCustom([]), lastModified: '', source: 'cache' };
  }
}

export async function parseExcelSporoviAsync(forceRefresh = false): Promise<{
  sporovi: UpravniSpor[];
  lastModified: string;
  source: 'live' | 'cache';
}> {
  const [overrides, customSporovi] = await Promise.all([
    getSporoviOverridesAsync(),
    getCustomSporoviAsync(),
  ]);
  const parsed = parseExcelSporovi(forceRefresh, overrides, customSporovi);
  const enrichedSporovi = await enrichSporoviWithZupRjesenja(parsed.sporovi);
  return {
    ...parsed,
    sporovi: enrichedSporovi,
  };
}
