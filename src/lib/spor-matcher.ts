import type { UpravniSpor } from '@/lib/upravni-sporovi';
import { cleanPartyName, extractUpIKlase, extractUpIiKlase, normalizeHr } from '@/lib/spor-zup-matcher';

export interface NormalizedCaseNumber {
  type: 'usi' | 'usz';
  num: string;
  year: string;
  key: string;
}

export type SporMatchReason =
  | 'poslovni_broj'
  | 'poslovni_broj_i_oib'
  | 'poslovni_broj_prvostupanjski'
  | 'klasa_up_ii'
  | 'oib_i_stranka'
  | 'oib'
  | 'klasa_up_i_i_stranka'
  | 'stranka';

export interface SporMatchCandidate {
  spor: UpravniSpor;
  score: number;
  confidence: 'visoka' | 'srednja' | 'niska';
  reason: SporMatchReason;
  reasonLabel: string;
}

export interface SporMatchResult {
  matchedSpor: UpravniSpor | null;
  confidence: 'visoka' | 'srednja' | 'niska' | null;
  reason: SporMatchReason | null;
  reasonLabel: string | null;
  candidates: SporMatchCandidate[];
}

export type SporIshodBucket = 'odbijeno' | 'uvazeno' | 'obustavljeno' | 'ostalo' | 'u_tijeku';

export interface OfficialSporStats {
  rjesavatelj: string;
  ukupno: number;
  uTijeku: number;
  rijeseno: number;
  odbijeno: number;
  uvazeno: number;
  obustavljeno: number;
  ostalo: number;
  stopaUspjeha: number;
  ukupnoTroskovaEur: number;
  nedavnePresude: Array<{
    id: string;
    poslovniBroj: string;
    tuzitelj: string;
    sud: string;
    presudaTroskovi: string;
    datumZapPresude: string;
    ishodBucket: SporIshodBucket;
  }>;
}

/**
 * Normalizira poslovni broj upravnog spora u kanonski oblik (type + broj + 4-znamenkasta godina).
 * Podržava sve varijante zapisa iz Excela, e-Komunikacije, OCR-a i mapa OneDrive-a:
 * npr. "Us I-1222/2025-16", "Us l - 1222_25", "UsI-1222-2025", "9Usl-1289/16", "Usž-412/2026-2".
 */
export function normalizePoslovniBroj(raw?: string | null): NormalizedCaseNumber | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // VUSRH: Usž / Usz
  const uszMatch = s.match(/(?:^|[^\p{L}])(?:\d*\s*)?Us[žz]\s*[-–_/]?\s*(\d{1,6})\s*[/_\-–]\s*(\d{2,4})(?:[-/]\d+)?/iu);
  if (uszMatch) {
    const num = String(parseInt(uszMatch[1], 10));
    const yrRaw = uszMatch[2];
    const year = yrRaw.length === 2 ? `20${yrRaw}` : yrRaw;
    return { type: 'usz', num, year, key: `usz:${num}/${year}` };
  }

  // Prvostupanjski upravni sud: Us I / UsI / Usl / Us l / Us 1
  const usiMatch = s.match(/(?:^|[^\p{L}])(?:\d*\s*)?Us\s*[Il1|]\s*[-–_/]?\s*(\d{1,6})\s*[/_\-–]\s*(\d{2,4})(?:[-/]\d+)?/iu);
  if (usiMatch) {
    const num = String(parseInt(usiMatch[1], 10));
    const yrRaw = usiMatch[2];
    const year = yrRaw.length === 2 ? `20${yrRaw}` : yrRaw;
    return { type: 'usi', num, year, key: `usi:${num}/${year}` };
  }

  return null;
}

/**
 * Pronalazi sve poslovne brojeve upravnih sporova u tekstu dokumenta.
 */
export function extractAllCaseNumbersFromText(text?: string | null): string[] {
  if (!text) return [];
  const results = new Map<string, string>();

  const regex = /(?:\b\d*\s*)?(?:Us[žz]|Us\s*[Il1|])\s*[-–_/]?\s*\d{1,6}\s*[/_\-–]\s*\d{2,4}(?:-\d+)?/giu;
  for (const m of text.matchAll(regex)) {
    const raw = m[0].replace(/\s+/g, ' ').trim();
    const norm = normalizePoslovniBroj(raw);
    if (!norm) continue;
    const formatted =
      norm.type === 'usz' ? `Usž-${norm.num}/${norm.year}` : `Us I-${norm.num}/${norm.year}`;
    if (!results.has(norm.key)) {
      results.set(norm.key, formatted);
    }
  }

  return Array.from(results.values());
}

const STOP_WORDS = new Set([
  'doo',
  'jdoo',
  'dd',
  'obrt',
  'vl',
  'sa',
  'po',
  'oib',
  'iz',
  'za',
  'od',
  'te',
  'na',
  'pp',
  'tuzitelj',
  'tuziteljica',
  'tuzitelja',
  'tuziteljice',
  'stranka',
  'grad',
  'opcina',
  'republika',
  'hrvatska',
  'zagreb',
  'split',
  'rijeka',
  'osijek',
]);

function tokenizeParty(str?: string | null): string[] {
  return normalizeHr(cleanPartyName(str))
    .split(/[\s,.;:()/"'„“\-–]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function tokensStemMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;

  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;

  // Razlika duljine najvise 3 znaka (npr. hrvatski padezi: Calusic <-> Calusica, Frano <-> Frane)
  if (longer.length - shorter.length > 3) return false;

  // Provjeri zajednicki prefiks (najmanje 4 znaka i >= shorter.length - 1)
  let prefixLen = 0;
  while (prefixLen < shorter.length && shorter[prefixLen] === longer[prefixLen]) {
    prefixLen++;
  }

  const minRequired = Math.max(4, shorter.length - 1);
  return prefixLen >= minRequired;
}

/**
 * Uspoređuje nazive stranaka uz toleranciju na hrvatske padeže (npr. "Frane Ćalušića" ↔ "Frano Ćalušić").
 */
export function isCroatianStemNameMatch(a?: string | null, b?: string | null): boolean {
  const ta = tokenizeParty(a);
  const tb = tokenizeParty(b);
  if (ta.length === 0 || tb.length === 0) return false;

  const [smaller, larger] = ta.length <= tb.length ? [ta, tb] : [tb, ta];

  let matchedCount = 0;
  for (const tok of smaller) {
    if (larger.some((lTok) => tokensStemMatch(tok, lTok))) {
      matchedCount++;
    }
  }

  if (smaller.length >= 2) {
    return matchedCount === smaller.length;
  }

  return smaller[0].length >= 5 && matchedCount === 1 && larger.some((l) => tokensStemMatch(smaller[0], l));
}

/**
 * Klasificira ishod upravnog spora u jednu od standardnih kategorija za statistiku i evidenciju službenika.
 */
export function classifySporIshod(
  spor: Pick<UpravniSpor, 'isPresudeno' | 'cekaAktPoPresudi' | 'presudaTroskovi' | 'visokiUpravniSud' | 'fazaOpis'>
): SporIshodBucket {
  const presudaText = (spor.presudaTroskovi || '').toLowerCase();
  const vusText = (spor.visokiUpravniSud || '').toLowerCase();
  const hasPresuda = Boolean(
    spor.isPresudeno ||
      presudaText.trim() !== '' ||
      spor.fazaOpis === 'Pravomoćno' ||
      spor.fazaOpis === 'Presuđeno'
  );

  if (!hasPresuda) return 'u_tijeku';

  // Ako postoji pravomoćna odluka VUSRH koja eksplicitno mijenja ishod, uzmi je u obzir uz prvostupanjsku
  const primaryText = presudaText || vusText;

  if (
    primaryText.includes('obustav') ||
    primaryText.includes('povuč') ||
    primaryText.includes('povuc')
  ) {
    return 'obustavljeno';
  }

  if (
    primaryText.includes('odbij') ||
    primaryText.includes('odbac') ||
    primaryText.includes('potvrđ') ||
    primaryText.includes('potvrd')
  ) {
    return 'odbijeno';
  }

  if (
    primaryText.includes('uvaž') ||
    primaryText.includes('uvaz') ||
    primaryText.includes('poništ') ||
    primaryText.includes('ponist') ||
    primaryText.includes('usvojen') ||
    primaryText.includes('usvaja') ||
    primaryText.includes('naložen') ||
    primaryText.includes('nalozen')
  ) {
    return 'uvazeno';
  }

  if (spor.cekaAktPoPresudi) return 'uvazeno';

  return 'ostalo';
}

export function getIshodBucketLabel(bucket: SporIshodBucket): string {
  switch (bucket) {
    case 'odbijeno':
      return 'Odbijena/odbačena tužba (uspjeh Ministarstva)';
    case 'uvazeno':
      return 'Uvažena tužba / poništeno rješenje';
    case 'obustavljeno':
      return 'Obustavljen spor';
    case 'ostalo':
      return 'Presuđeno (ostalo)';
    case 'u_tijeku':
    default:
      return 'U tijeku (bez presude)';
  }
}

/**
 * Uspoređuje dva zapisa imena službenika/rješavatelja (puno ime ili inicijali npr. "IG" ↔ "Ivan Graberec").
 */
export function isSameOfficialName(a?: string | null, b?: string | null, initials?: string): boolean {
  const na = normalizeHr(a).split(',')[0].trim();
  const nb = normalizeHr(b).split(',')[0].trim();
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) {
    const minLen = Math.min(na.length, nb.length);
    if (minLen >= 6) return true;
  }
  if (initials) {
    const ni = normalizeHr(initials);
    if (ni && (na === ni || nb === ni)) return true;
  }
  return false;
}

/**
 * Pronalazi najtočniji postojeći upravni spor za uvezeni paket s e-Komunikacije.
 */
export function matchExtractedToExistingSpor(
  query: {
    poslovniBroj?: string | null;
    sekundarniPoslovniBrojevi?: string[];
    tuzitelj?: string | null;
    oib?: string | null;
    pobijaniAkt?: string | null;
    prvostupanjskiAkt?: string | null;
    sud?: string | null;
    sviTekstoviKlase?: string[];
  },
  existingSporovi: UpravniSpor[]
): SporMatchResult {
  if (!existingSporovi || existingSporovi.length === 0) {
    return { matchedSpor: null, confidence: null, reason: null, reasonLabel: null, candidates: [] };
  }

  const primaryNorm = normalizePoslovniBroj(query.poslovniBroj);
  const secondaryNorms = new Set<string>();
  for (const pb of query.sekundarniPoslovniBrojevi || []) {
    const n = normalizePoslovniBroj(pb);
    if (n && (!primaryNorm || n.key !== primaryNorm.key)) {
      secondaryNorms.add(n.key);
    }
  }

  const combinedAktText = [
    query.pobijaniAkt || '',
    query.prvostupanjskiAkt || '',
    ...(query.sviTekstoviKlase || []),
  ].join(' ');
  const queryUpIi = new Set(extractUpIiKlase(combinedAktText));
  const queryUpI = new Set(extractUpIKlase(combinedAktText));
  const queryOib = (query.oib || '').replace(/\D/g, '');
  const querySudNorm = normalizeHr(query.sud);

  const scored: SporMatchCandidate[] = [];

  for (const spor of existingSporovi) {
    let score = 0;
    let primaryReason: SporMatchReason | null = null;
    const reasonParts: string[] = [];

    const sporNorm = normalizePoslovniBroj(spor.poslovniBroj);
    const sporVusNorm = normalizePoslovniBroj(spor.visokiUpravniSud);

    const caseMatchedPrimary = Boolean(
      primaryNorm &&
        ((sporNorm && sporNorm.key === primaryNorm.key) ||
          (sporVusNorm && sporVusNorm.key === primaryNorm.key))
    );
    const caseMatchedSecondary = Boolean(
      !caseMatchedPrimary && sporNorm && secondaryNorms.has(sporNorm.key)
    );

    if (caseMatchedPrimary) {
      score += 100;
      primaryReason = 'poslovni_broj';
      reasonParts.push(`poslovni broj ${spor.poslovniBroj}`);
    } else if (caseMatchedSecondary) {
      score += 95;
      primaryReason = 'poslovni_broj_prvostupanjski';
      reasonParts.push(`prvostupanjski poslovni broj ${spor.poslovniBroj}`);
    }

    // UP/II Klasa
    const sporUpIi = extractUpIiKlase(`${spor.upIiRjesenje || ''} ${spor.vrijednostNapomena || ''}`);
    const upIiHit = sporUpIi.find((k) => queryUpIi.has(k));
    if (upIiHit) {
      score += 85;
      if (!primaryReason) primaryReason = 'klasa_up_ii';
      reasonParts.push(`KLASA ${upIiHit}`);
    }

    // OIB
    const sporOib = (spor.oib || '').replace(/\D/g, '');
    const oibHit = Boolean(queryOib.length === 11 && sporOib.length === 11 && queryOib === sporOib);
    if (oibHit) {
      score += 55;
      if (primaryReason === 'poslovni_broj') {
        primaryReason = 'poslovni_broj_i_oib';
      } else if (!primaryReason) {
        primaryReason = 'oib';
      }
      reasonParts.push(`OIB ${queryOib}`);
    }

    // UP/I Klasa
    const sporUpI = extractUpIKlase(`${spor.upIiRjesenje || ''} ${spor.vrijednostNapomena || ''}`);
    const upIHit = sporUpI.find((k) => queryUpI.has(k));
    if (upIHit) {
      score += 40;
      reasonParts.push(`I. st. KLASA ${upIHit}`);
    }

    // Stranka / Tužitelj (s tolerancijom na padeže)
    const nameHit = isCroatianStemNameMatch(query.tuzitelj, spor.tuzitelj);
    if (nameHit) {
      score += 35;
      if (primaryReason === 'oib') {
        primaryReason = 'oib_i_stranka';
      } else if (!primaryReason && upIHit) {
        primaryReason = 'klasa_up_i_i_stranka';
      } else if (!primaryReason) {
        primaryReason = 'stranka';
      }
      reasonParts.push(`tužitelj ${spor.tuzitelj}`);
    }

    // Bonus za isti sud
    if (querySudNorm && spor.sud && normalizeHr(spor.sud) === querySudNorm) {
      score += 5;
    }

    // Blagi penal za uklonjene (dismissed) sporove ako postoji aktivni kandidat
    if (spor.isDismissed) {
      score -= 10;
    }

    if (score >= 35 && primaryReason) {
      const confidence: SporMatchCandidate['confidence'] =
        score >= 95 ? 'visoka' : score >= 70 ? 'srednja' : 'niska';
      scored.push({
        spor,
        score,
        confidence,
        reason: primaryReason,
        reasonLabel: `Prepoznato po: ${reasonParts.join(' + ')}`,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // Prednost aktivnom (nepresuđenom) sporu ako su bodovi identični
    if (!a.spor.isPresudeno && b.spor.isPresudeno) return -1;
    if (a.spor.isPresudeno && !b.spor.isPresudeno) return 1;
    return (b.spor.rbr || 0) - (a.spor.rbr || 0);
  });

  const best = scored[0];
  if (!best || best.score < 70) {
    return {
      matchedSpor: null,
      confidence: null,
      reason: null,
      reasonLabel: null,
      candidates: scored.slice(0, 5),
    };
  }

  return {
    matchedSpor: best.spor,
    confidence: best.confidence,
    reason: best.reason,
    reasonLabel: best.reasonLabel,
    candidates: scored.slice(0, 5),
  };
}

/**
 * Računa kompletnu statistiku i evidenciju ishoda upravnih sporova za određenog službenika/rješavatelja.
 */
export function computeOfficialSporStats(
  rjesavateljName: string,
  sporovi: UpravniSpor[],
  initials?: string
): OfficialSporStats {
  let ukupno = 0;
  let uTijeku = 0;
  let rijeseno = 0;
  let odbijeno = 0;
  let uvazeno = 0;
  let obustavljeno = 0;
  let ostalo = 0;
  let ukupnoTroskovaEur = 0;
  const nedavnePresude: OfficialSporStats['nedavnePresude'] = [];

  for (const s of sporovi) {
    if (s.isDismissed) continue;
    if (!isSameOfficialName(s.rjesavatelj, rjesavateljName, initials)) continue;

    ukupno++;
    const isCompleted = Boolean(s.isPresudeno && !s.cekaAktPoPresudi);
    const bucket = classifySporIshod(s);

    if (isCompleted) {
      rijeseno++;
    } else {
      uTijeku++;
    }

    if (bucket === 'odbijeno') odbijeno++;
    else if (bucket === 'uvazeno') uvazeno++;
    else if (bucket === 'obustavljeno') obustavljeno++;
    else if (bucket === 'ostalo') ostalo++;

    if (s.troskoviInfo?.imaTroskova && s.troskoviInfo.iznos) {
      const str = s.troskoviInfo.iznos.trim();
      const lower = str.toLowerCase();
      const numMatch = str.match(/\d+(?:[.,]\d+)*/);
      if (numMatch) {
        let clean = numMatch[0];
        if (clean.includes('.') && clean.includes(',')) {
          clean = clean.replace(/\./g, '').replace(',', '.');
        } else if (clean.includes(',')) {
          clean = clean.replace(',', '.');
        }
        const val = parseFloat(clean);
        if (!Number.isNaN(val)) {
          ukupnoTroskovaEur +=
            lower.includes('kn') || lower.includes('kuna')
              ? Math.round((val / 7.5345) * 100) / 100
              : Math.round(val * 100) / 100;
        }
      }
    }

    if (s.isPresudeno) {
      nedavnePresude.push({
        id: s.id,
        poslovniBroj: s.poslovniBroj || '-',
        tuzitelj: s.tuzitelj || '-',
        sud: s.sud || '-',
        presudaTroskovi: s.presudaTroskovi || 'Presuđeno',
        datumZapPresude: s.datumZapPresude || '',
        ishodBucket: bucket,
      });
    }
  }

  const poznatiIshodi = odbijeno + uvazeno + obustavljeno;
  const stopaUspjeha =
    poznatiIshodi > 0 ? Math.round(((odbijeno + obustavljeno) / poznatiIshodi) * 100) : 0;

  return {
    rjesavatelj: rjesavateljName,
    ukupno,
    uTijeku,
    rijeseno,
    odbijeno,
    uvazeno,
    obustavljeno,
    ostalo,
    stopaUspjeha,
    ukupnoTroskovaEur: Math.round(ukupnoTroskovaEur * 100) / 100,
    nedavnePresude: nedavnePresude.slice(-8).reverse(),
  };
}
