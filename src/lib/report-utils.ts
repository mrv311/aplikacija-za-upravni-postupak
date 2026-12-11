import * as XLSX from 'xlsx';
import {
  formatIsoDateHr,
  getIshodMeta,
  getPodrucjeFullLabel,
  normalizeDateToIso,
  type EnrichedPredmet,
  type PredmetPodrucje,
  type PredmetIshod,
} from './predmet-meta';

export type ReportPeriodPreset =
  | 'ova-godina'
  | 'prosla-godina'
  | 'kvartal'
  | 'mjesec'
  | 'sve'
  | 'custom';

export interface ReportFilters {
  period: ReportPeriodPreset;
  customOd?: string; // YYYY-MM-DD
  customDo?: string; // YYYY-MM-DD
  podrucje?: string; // 'Sva' | 'NUV' | 'VD' ...
  status?: string; // 'Svi' | 'aktivan' | 'arhiviran' | 'na_potpisu'
  ishod?: string; // 'Svi' | 'Odbijena žalba' ...
  sluzbenik?: string; // 'Svi' | '__nerasporedjeno__' | ime službenika
  query?: string;
}

export interface SluzbenikReportRow {
  sluzbenik: string;
  ukupnoZaduzeno: number;
  uRadu: number;
  rijeseno: number;
  ukupnoParafirano: number;
  rjesenjaParaf: number;
  dopisiZalbaParaf: number;
  odgovoriNaTuzbuParaf: number;
  ostaliParafi: number;
  vracenoNaDoradu: number;
}

export interface ReportMetrics {
  ukupnoPredmeta: number;
  ukupnoZaprimljenoURazdoblju: number;
  ukupnoRijeseno: number;
  ukupnoURadu: number;
  ukupnoNaPotpisu: number;
  stopaRjesavanja: number; // postotak npr. 85.5
  ukupnoURoku: number;
  ukupnoPrekoracenRok: number;
  postotakURoku: number; // postotak npr. 92.3
  prosjecnoTrajanjeRjesavanjaDana: number;
  prosjecnoTrajanjeAktivnihDana: number;
  ukupnoParafa: number;
  ukupnoVracenoNaDoradu: number;
  ishodiBreakdown: Array<{
    ishod: string;
    label: string;
    count: number;
    percentage: number;
    color: string;
  }>;
  podrucjaBreakdown: Array<{
    podrucje: string;
    count: number;
    percentage: number;
    rijeseno: number;
    uRadu: number;
  }>;
  sluzbeniciBreakdown: SluzbenikReportRow[];
  mjesecniTrend: Array<{
    key: string;
    mjesecNaziv: string;
    zaprimljeno: number;
    rijeseno: number;
  }>;
  rizicniPredmeti: EnrichedPredmet[];
}

const HR_MJESECI = [
  'Sij',
  'Velj',
  'Ožu',
  'Tra',
  'Svi',
  'Lip',
  'Srp',
  'Kol',
  'Ruj',
  'Lis',
  'Stu',
  'Pro',
];

export function getDateRangeForPreset(
  preset: ReportPeriodPreset,
  customOd?: string,
  customDo?: string
): { od: Date | null; do: Date | null; label: string } {
  const now = new Date();
  const currentYear = now.getFullYear();

  switch (preset) {
    case 'ova-godina': {
      const od = new Date(currentYear, 0, 1, 0, 0, 0);
      const doDate = new Date(currentYear, 11, 31, 23, 59, 59);
      return { od, do: doDate, label: `Tekuća godina (${currentYear}.)` };
    }
    case 'prosla-godina': {
      const prevYear = currentYear - 1;
      const od = new Date(prevYear, 0, 1, 0, 0, 0);
      const doDate = new Date(prevYear, 11, 31, 23, 59, 59);
      return { od, do: doDate, label: `Prethodna godina (${prevYear}.)` };
    }
    case 'kvartal': {
      const od = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      od.setHours(0, 0, 0, 0);
      return { od, do: now, label: 'Zadnjih 90 dana (kvartal)' };
    }
    case 'mjesec': {
      const od = new Date(currentYear, now.getMonth(), 1, 0, 0, 0);
      const doDate = new Date(currentYear, now.getMonth() + 1, 0, 23, 59, 59);
      const mjNaziv = HR_MJESECI[now.getMonth()];
      return { od, do: doDate, label: `Tekući mjesec (${mjNaziv} ${currentYear}.)` };
    }
    case 'custom': {
      const od = customOd ? new Date(`${customOd}T00:00:00`) : null;
      const doDate = customDo ? new Date(`${customDo}T23:59:59`) : null;
      const odStr = customOd ? new Date(customOd).toLocaleDateString('hr-HR') : 'početka';
      const doStr = customDo ? new Date(customDo).toLocaleDateString('hr-HR') : 'danas';
      return { od, do: doDate, label: `Razdoblje od ${odStr} do ${doStr}` };
    }
    case 'sve':
    default:
      return { od: null, do: null, label: 'Sve vrijeme (cjelokupna evidencija)' };
  }
}

/**
 * Izračunava trajanje rješavanja predmeta u danima i provjerava poštivanje ZUP roka (60 dana od predaje žalbe).
 */
export function getPredmetDurationInfo(predmet: EnrichedPredmet): {
  days: number;
  isResolved: boolean;
  isOverdue: boolean;
  hasAppealDate: boolean;
  statusLabel: string;
} {
  const isResolved =
    predmet.status === 'arhiviran' ||
    Boolean(predmet.datum_rjesavanja) ||
    Boolean(predmet.datum_slanja_na_potpis);

  const rawStart = predmet.datum_predaje_zalbe;
  const start = rawStart ? new Date(rawStart) : null;
  if (!start || Number.isNaN(start.getTime())) {
    return {
      days: 0,
      isResolved,
      isOverdue: false,
      hasAppealDate: false,
      statusLabel: 'Čeka datum predaje žalbe',
    };
  }

  let end: Date;
  if (isResolved) {
    const rawEnd = predmet.datum_rjesavanja || predmet.datum_slanja_na_potpis;
    end = rawEnd ? new Date(rawEnd) : new Date();
    if (Number.isNaN(end.getTime())) end = new Date();
  } else {
    end = new Date();
  }

  const utcStart = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const utcEnd = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  const diffDays = Math.max(0, Math.floor((utcEnd - utcStart) / (1000 * 60 * 60 * 24)));

  const isOverdue = diffDays > 60;
  let statusLabel = '';
  if (isResolved) {
    statusLabel = isOverdue
      ? `Riješeno uz prekoračenje (+${diffDays - 60} d.)`
      : `Riješeno u roku (${diffDays} d.)`;
  } else {
    statusLabel = isOverdue
      ? `Prekoračen rok (+${diffDays - 60} d.)`
      : `U roku (${diffDays}/60 d.)`;
  }

  return { days: diffDays, isResolved, isOverdue, hasAppealDate: true, statusLabel };
}

/**
 * Filtrira popis predmeta prema zadanim parametrima.
 */
export function filterPredmeti(
  predmeti: EnrichedPredmet[],
  filters: ReportFilters
): EnrichedPredmet[] {
  const { od, do: doDate } = getDateRangeForPreset(
    filters.period,
    filters.customOd,
    filters.customDo
  );

  return predmeti.filter((p) => {
    // 1. Datumski filter po datumu zaprimanja (ili rješavanja ako je arhiviran)
    if (od || doDate) {
      const datumRef = p.datum_zaprimanja ? new Date(p.datum_zaprimanja) : null;
      if (datumRef && !Number.isNaN(datumRef.getTime())) {
        if (od && datumRef < od) return false;
        if (doDate && datumRef > doDate) return false;
      }
    }

    // 2. Područje (NUV, VD, NZZV ili novo dodani postupci)
    if (filters.podrucje && filters.podrucje !== 'Sva') {
      if ((p.podrucje || 'Ostalo').toLowerCase() !== filters.podrucje.toLowerCase()) {
        return false;
      }
    }

    // 3. Status
    if (filters.status && filters.status !== 'Svi') {
      if (filters.status === 'na_potpisu') {
        if (p.faza !== 'Na potpisu') return false;
      } else if (filters.status === 'aktivan') {
        if (p.status !== 'aktivan') return false;
      } else if (filters.status === 'arhiviran') {
        if (p.status !== 'arhiviran') return false;
      }
    }

    // 4. Ishod
    if (filters.ishod && filters.ishod !== 'Svi') {
      if ((p.ishod || '').toLowerCase() !== filters.ishod.toLowerCase()) {
        return false;
      }
    }

    // 4b. Službenik (Obrađivač)
    if (filters.sluzbenik && filters.sluzbenik !== 'Svi') {
      if (filters.sluzbenik === '__nerasporedjeno__') {
        if (p.sluzbenik_ime) return false;
      } else {
        const sLower = filters.sluzbenik.toLowerCase().trim();
        const assignedMatch = (p.sluzbenik_ime || '').toLowerCase().trim() === sLower;
        const parafMatch =
          Array.isArray(p.parafi) &&
          p.parafi.some((pf) => (pf.sluzbenik_ime || '').toLowerCase().trim() === sLower);
        if (!assignedMatch && !parafMatch) return false;
      }
    }

    // 5. Pretraga (klasa, urbroj, stranka, napomena, službenik)
    if (filters.query && filters.query.trim()) {
      const q = filters.query.toLowerCase().trim();
      const match =
        (p.klasa || '').toLowerCase().includes(q) ||
        (p.urbroj || '').toLowerCase().includes(q) ||
        (p.stranka || '').toLowerCase().includes(q) ||
        (p.napomena || '').toLowerCase().includes(q) ||
        (p.sluzbenik_ime || '').toLowerCase().includes(q);
      if (!match) return false;
    }

    return true;
  });
}

/**
 * Računa sve statističke metrike, raspodjele i trendove za filtrirani skup predmeta.
 */
export function calculateReportMetrics(filtered: EnrichedPredmet[]): ReportMetrics {
  const ukupnoPredmeta = filtered.length;

  let ukupnoRijeseno = 0;
  let ukupnoURadu = 0;
  let ukupnoNaPotpisu = 0;
  let ukupnoURoku = 0;
  let ukupnoPrekoracenRok = 0;
  let zbrojDanaRjesavanja = 0;
  let brojPredmetaSaDanima = 0;
  let zbrojDanaAktivnih = 0;
  let brojAktivnihSaDanima = 0;
  let ukupnoParafa = 0;
  let ukupnoVracenoNaDoradu = 0;

  const ishodiMap = new Map<string, number>();
  const podrucjaMap = new Map<string, { count: number; rijeseno: number; uRadu: number }>();
  const sluzbeniciMap = new Map<string, SluzbenikReportRow>();
  const rizicniPredmeti: EnrichedPredmet[] = [];

  const getOrCreateSluzbenikRow = (ime: string): SluzbenikReportRow => {
    const key = ime.trim() || 'Neraspoređeno / U mom radu';
    if (!sluzbeniciMap.has(key)) {
      sluzbeniciMap.set(key, {
        sluzbenik: key,
        ukupnoZaduzeno: 0,
        uRadu: 0,
        rijeseno: 0,
        ukupnoParafirano: 0,
        rjesenjaParaf: 0,
        dopisiZalbaParaf: 0,
        odgovoriNaTuzbuParaf: 0,
        ostaliParafi: 0,
        vracenoNaDoradu: 0,
      });
    }
    return sluzbeniciMap.get(key)!;
  };

  // Mjesečni trend (zadnjih 12 mjeseci ili mjeseci tekuće godine)
  const now = new Date();
  const currentYear = now.getFullYear();
  const mjesecniTrendMap = new Map<string, { zaprimljeno: number; rijeseno: number }>();

  // Inicijaliziraj 12 mjeseci
  for (let m = 0; m < 12; m++) {
    const key = `${currentYear}-${String(m + 1).padStart(2, '0')}`;
    mjesecniTrendMap.set(key, { zaprimljeno: 0, rijeseno: 0 });
  }

  for (const p of filtered) {
    const isResolved =
      p.status === 'arhiviran' ||
      Boolean(p.datum_rjesavanja) ||
      (p.faza === 'Na potpisu' && Boolean(p.datum_slanja_na_potpis));

    const duration = getPredmetDurationInfo(p);

    if (isResolved) {
      ukupnoRijeseno++;
      if (duration.hasAppealDate) {
        zbrojDanaRjesavanja += duration.days;
        brojPredmetaSaDanima++;
      }
      if (duration.isOverdue) {
        ukupnoPrekoracenRok++;
      } else {
        ukupnoURoku++;
      }

      // Ishodi
      const ishodKey = p.ishod || 'Neodređen ishod';
      ishodiMap.set(ishodKey, (ishodiMap.get(ishodKey) || 0) + 1);
    } else {
      ukupnoURadu++;
      if (p.faza === 'Na potpisu') {
        ukupnoNaPotpisu++;
      }
      if (duration.hasAppealDate) {
        zbrojDanaAktivnih += duration.days;
        brojAktivnihSaDanima++;
      }

      if (duration.isOverdue) {
        ukupnoPrekoracenRok++;
        rizicniPredmeti.push(p);
      } else {
        ukupnoURoku++;
        // Ako je preostalo manje od 15 dana (duration.days >= 45)
        if (duration.hasAppealDate && duration.days >= 45) {
          rizicniPredmeti.push(p);
        }
      }
    }

    // Područja
    const podrucjeKey = p.podrucje || 'Ostalo';
    const podrucjeData = podrucjaMap.get(podrucjeKey) || { count: 0, rijeseno: 0, uRadu: 0 };
    podrucjeData.count++;
    if (isResolved) podrucjeData.rijeseno++;
    else podrucjeData.uRadu++;
    podrucjaMap.set(podrucjeKey, podrucjeData);

    // Službenici (zaduženje predmeta)
    const assignedSluzbenik = (p.sluzbenik_ime || '').trim() || 'Neraspoređeno / U mom radu';
    const sluzbRow = getOrCreateSluzbenikRow(assignedSluzbenik);
    sluzbRow.ukupnoZaduzeno++;
    if (isResolved) sluzbRow.rijeseno++;
    else sluzbRow.uRadu++;

    // Evidencija parafa u predmetu
    if (Array.isArray(p.parafi)) {
      for (const pf of p.parafi) {
        const pfOwner = (pf.sluzbenik_ime || p.sluzbenik_ime || '').trim() || 'Neraspoređeno / U mom radu';
        const pfRow = getOrCreateSluzbenikRow(pfOwner);

        if (pf.status === 'Vraćeno na doradu') {
          ukupnoVracenoNaDoradu++;
          pfRow.vracenoNaDoradu++;
        } else {
          ukupnoParafa++;
          pfRow.ukupnoParafirano++;
          const vrstaLower = (pf.vrsta_akta || '').toLowerCase();
          if (vrstaLower.includes('drugostupanjsko') || vrstaLower.includes('rješenje')) {
            pfRow.rjesenjaParaf++;
          } else if (vrstaLower.includes('dopis')) {
            pfRow.dopisiZalbaParaf++;
          } else if (vrstaLower.includes('tužb')) {
            pfRow.odgovoriNaTuzbuParaf++;
          } else {
            pfRow.ostaliParafi++;
          }
        }
      }
    }

    // Mjesečna dinamika
    if (p.datum_zaprimanja) {
      const zaprDate = new Date(p.datum_zaprimanja);
      if (!Number.isNaN(zaprDate.getTime())) {
        const ym = `${zaprDate.getFullYear()}-${String(zaprDate.getMonth() + 1).padStart(2, '0')}`;
        if (mjesecniTrendMap.has(ym)) {
          const entry = mjesecniTrendMap.get(ym)!;
          entry.zaprimljeno++;
        }
      }
    }

    const datumRj = p.datum_rjesavanja || p.datum_slanja_na_potpis;
    if (datumRj) {
      const rjDate = new Date(datumRj);
      if (!Number.isNaN(rjDate.getTime())) {
        const ym = `${rjDate.getFullYear()}-${String(rjDate.getMonth() + 1).padStart(2, '0')}`;
        if (mjesecniTrendMap.has(ym)) {
          const entry = mjesecniTrendMap.get(ym)!;
          entry.rijeseno++;
        }
      }
    }
  }

  const stopaRjesavanja =
    ukupnoPredmeta > 0 ? Number(((ukupnoRijeseno / ukupnoPredmeta) * 100).toFixed(1)) : 0;
  const postotakURoku =
    ukupnoPredmeta > 0 ? Number(((ukupnoURoku / ukupnoPredmeta) * 100).toFixed(1)) : 100;
  const prosjecnoTrajanjeRjesavanjaDana =
    brojPredmetaSaDanima > 0 ? Math.round(zbrojDanaRjesavanja / brojPredmetaSaDanima) : 0;
  const prosjecnoTrajanjeAktivnihDana =
    brojAktivnihSaDanima > 0 ? Math.round(zbrojDanaAktivnih / brojAktivnihSaDanima) : 0;

  const ishodiBreakdown = Array.from(ishodiMap.entries())
    .map(([ishod, count]) => ({
      ishod,
      label: getIshodMeta(ishod)?.shortLabel || ishod,
      count,
      percentage:
        ukupnoRijeseno > 0 ? Number(((count / ukupnoRijeseno) * 100).toFixed(1)) : 0,
      color: getIshodMeta(ishod)?.chartColor || '#94a3b8',
    }))
    .sort((a, b) => b.count - a.count);

  const podrucjaBreakdown = Array.from(podrucjaMap.entries())
    .map(([podrucje, data]) => ({
      podrucje,
      count: data.count,
      percentage:
        ukupnoPredmeta > 0 ? Number(((data.count / ukupnoPredmeta) * 100).toFixed(1)) : 0,
      rijeseno: data.rijeseno,
      uRadu: data.uRadu,
    }))
    .sort((a, b) => b.count - a.count);

  const mjesecniTrend = Array.from(mjesecniTrendMap.entries()).map(([key, data]) => {
    const [, monthStr] = key.split('-');
    const mIndex = parseInt(monthStr, 10) - 1;
    const mjesecNaziv = HR_MJESECI[mIndex] || monthStr;
    return {
      key,
      mjesecNaziv,
      zaprimljeno: data.zaprimljeno,
      rijeseno: data.rijeseno,
    };
  });

  const sluzbeniciBreakdown = Array.from(sluzbeniciMap.values()).sort((a, b) => {
    if (a.sluzbenik === 'Neraspoređeno / U mom radu') return 1;
    if (b.sluzbenik === 'Neraspoređeno / U mom radu') return -1;
    return b.ukupnoZaduzeno + b.ukupnoParafirano - (a.ukupnoZaduzeno + a.ukupnoParafirano);
  });

  // Sortiraj rizične po prekoračenju / hitnosti
  rizicniPredmeti.sort((a, b) => {
    const da = getPredmetDurationInfo(a).days;
    const db = getPredmetDurationInfo(b).days;
    return db - da;
  });

  return {
    ukupnoPredmeta,
    ukupnoZaprimljenoURazdoblju: ukupnoPredmeta,
    ukupnoRijeseno,
    ukupnoURadu,
    ukupnoNaPotpisu,
    stopaRjesavanja,
    ukupnoURoku,
    ukupnoPrekoracenRok,
    postotakURoku,
    prosjecnoTrajanjeRjesavanjaDana,
    prosjecnoTrajanjeAktivnihDana,
    ukupnoParafa,
    ukupnoVracenoNaDoradu,
    ishodiBreakdown,
    podrucjaBreakdown,
    sluzbeniciBreakdown,
    mjesecniTrend,
    rizicniPredmeti,
  };
}

/**
 * Izvozi filtrirani skup predmeta u CSV datoteku prilagođenu za hrvatski Excel
 * (s točka-zarezom kao separatorom i UTF-8 BOM predznakom radi č, ć, ž, š, đ).
 */
export function exportReportToCsv(predmeti: EnrichedPredmet[], filename?: string): void {
  const headers = [
    'Klasa',
    'Urbroj',
    'Stranka / Žalitelj',
    'Upravno područje',
    'Zaduženi službenik',
    'Datum dodjele',
    'Status spisa',
    'Faza postupka',
    'Datum zaprimanja (Ministarstvo)',
    'Datum predaje žalbe',
    'Datum rješavanja / potpisa',
    'Utrošeno dana',
    'Status ZUP roka (60 d.)',
    'Ishod rješenja',
    'Broj parafa',
    'Evidentirani parafi',
    'Pohranjeno u praksu',
    'Napomena',
  ];

  const rows = predmeti.map((p) => {
    const duration = getPredmetDurationInfo(p);
    const datumZaprimanjaStr = p.datum_zaprimanja
      ? new Date(p.datum_zaprimanja).toLocaleDateString('hr-HR')
      : '';
    const datumPredajeZalbeStr = p.datum_predaje_zalbe
      ? new Date(p.datum_predaje_zalbe).toLocaleDateString('hr-HR')
      : '';
    const datumDodjeleStr = p.datum_dodjele
      ? new Date(p.datum_dodjele).toLocaleDateString('hr-HR')
      : '';
    const datumRjesavanjaStr = p.datum_rjesavanja || p.datum_slanja_na_potpis
      ? new Date((p.datum_rjesavanja || p.datum_slanja_na_potpis)!).toLocaleDateString('hr-HR')
      : '';
    const zupRokStatus = !duration.hasAppealDate
      ? 'Čeka datum predaje žalbe'
      : duration.isOverdue
      ? 'Prekoračen rok'
      : 'U zakonskom roku';
    const praksaStr = p.poslano_u_praksu ? 'Da' : 'Ne';
    const parafiList = Array.isArray(p.parafi) ? p.parafi : [];
    const parafiSummary = parafiList
      .map(
        (pf) =>
          `${pf.status}: ${pf.vrsta_akta} (${
            pf.datum ? new Date(pf.datum).toLocaleDateString('hr-HR') : ''
          })`
      )
      .join(' | ');

    const escapeCsv = (str: string | undefined | null) => {
      const val = str ? String(str).replace(/"/g, '""').replace(/\r?\n/g, ' ') : '';
      return `"${val}"`;
    };

    return [
      escapeCsv(p.klasa),
      escapeCsv(p.urbroj),
      escapeCsv(p.stranka),
      escapeCsv(getPodrucjeFullLabel(p.podrucje)),
      escapeCsv(p.sluzbenik_ime || 'Neraspoređeno / U mom radu'),
      escapeCsv(datumDodjeleStr),
      escapeCsv(p.status === 'arhiviran' ? 'Arhiviran (A/A)' : 'Aktivan u radu'),
      escapeCsv(p.faza || 'Novo'),
      escapeCsv(datumZaprimanjaStr),
      escapeCsv(datumPredajeZalbeStr),
      escapeCsv(datumRjesavanjaStr),
      escapeCsv(duration.hasAppealDate ? String(duration.days) : '-'),
      escapeCsv(zupRokStatus),
      escapeCsv(p.ishod || 'U radu / bez ishoda'),
      escapeCsv(String(parafiList.length)),
      escapeCsv(parafiSummary),
      escapeCsv(praksaStr),
      escapeCsv(p.napomena || ''),
    ].join(';');
  });

  const csvContent = '\uFEFF' + [headers.map((h) => `"${h}"`).join(';'), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  const defaultFilename = `Izvjesce_o_radu_${new Date().toISOString().split('T')[0]}.csv`;
  link.setAttribute('href', url);
  link.setAttribute('download', filename || defaultFilename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export type ReportExportColumnId =
  | 'rbr'
  | 'stranka'
  | 'klasa'
  | 'datum_zaprimanja'
  | 'urbroj'
  | 'podrucje'
  | 'sluzbenik'
  | 'datum_predaje_zalbe'
  | 'datum_rjesavanja'
  | 'trajanje'
  | 'zup_rok'
  | 'status_ishod'
  | 'napomena';

export type ReportSortOption =
  | 'zaprimanje-desc'
  | 'zaprimanje-asc'
  | 'stranka-asc'
  | 'klasa-asc'
  | 'klasa-desc';

export interface PrintExportConfig {
  columns: ReportExportColumnId[];
  sortBy: ReportSortOption;
  showSubtitle: boolean;
  showOfficialHeader: boolean;
  showSignatureBlock: boolean;
  orientation: 'portrait' | 'landscape';
  fontSize: 'normal' | 'compact';
}

export interface ReportExportColumnMeta {
  id: ReportExportColumnId;
  label: string;
  header: string;
  minWidth: number;
  maxWidth: number;
  align: 'left' | 'center' | 'right';
  isDate?: boolean;
  isMono?: boolean;
  isNumber?: boolean;
}

export const REPORT_EXPORT_COLUMNS: ReportExportColumnMeta[] = [
  {
    id: 'rbr',
    label: 'R. br.',
    header: 'R. br.',
    minWidth: 7,
    maxWidth: 9,
    align: 'center',
    isNumber: true,
  },
  {
    id: 'stranka',
    label: 'Stranka / Žalitelj (Naziv)',
    header: 'Stranka / Žalitelj',
    minWidth: 26,
    maxWidth: 48,
    align: 'left',
  },
  {
    id: 'klasa',
    label: 'Klasa',
    header: 'Klasa',
    minWidth: 22,
    maxWidth: 28,
    align: 'left',
    isMono: true,
  },
  {
    id: 'datum_zaprimanja',
    label: 'Datum zaprimanja',
    header: 'Datum zaprimanja',
    minWidth: 16,
    maxWidth: 19,
    align: 'center',
    isDate: true,
  },
  {
    id: 'urbroj',
    label: 'Urbroj',
    header: 'Urbroj',
    minWidth: 18,
    maxWidth: 26,
    align: 'left',
    isMono: true,
  },
  {
    id: 'podrucje',
    label: 'Upravno područje',
    header: 'Upravno područje',
    minWidth: 22,
    maxWidth: 34,
    align: 'left',
  },
  {
    id: 'sluzbenik',
    label: 'Obrađivač',
    header: 'Obrađivač',
    minWidth: 18,
    maxWidth: 28,
    align: 'left',
  },
  {
    id: 'datum_predaje_zalbe',
    label: 'Datum predaje žalbe',
    header: 'Predaja žalbe',
    minWidth: 16,
    maxWidth: 19,
    align: 'center',
    isDate: true,
  },
  {
    id: 'datum_rjesavanja',
    label: 'Datum rješavanja / potpisa',
    header: 'Riješeno / Potpis',
    minWidth: 16,
    maxWidth: 20,
    align: 'center',
    isDate: true,
  },
  {
    id: 'trajanje',
    label: 'Trajanje (dana)',
    header: 'Trajanje (d.)',
    minWidth: 12,
    maxWidth: 15,
    align: 'right',
    isNumber: true,
  },
  {
    id: 'zup_rok',
    label: 'ZUP rok (60 d.)',
    header: 'ZUP rok (60 d.)',
    minWidth: 20,
    maxWidth: 30,
    align: 'left',
  },
  {
    id: 'status_ishod',
    label: 'Status / Ishod',
    header: 'Status / Ishod',
    minWidth: 18,
    maxWidth: 34,
    align: 'left',
  },
  {
    id: 'napomena',
    label: 'Napomena',
    header: 'Napomena',
    minWidth: 24,
    maxWidth: 50,
    align: 'left',
  },
];

export const REPORT_EXPORT_COLUMNS_MAP = new Map<ReportExportColumnId, ReportExportColumnMeta>(
  REPORT_EXPORT_COLUMNS.map((c) => [c.id, c])
);

export const REPORT_EXPORT_PRESETS: Array<{
  id: 'osnovni' | 'uredski' | 'detaljni';
  label: string;
  description: string;
  columns: ReportExportColumnId[];
  orientation: 'portrait' | 'landscape';
}> = [
  {
    id: 'osnovni',
    label: 'Osnovni popis',
    description: 'R. br., Naziv stranke, Klasa, Datum zaprimanja',
    columns: ['rbr', 'stranka', 'klasa', 'datum_zaprimanja'],
    orientation: 'portrait',
  },
  {
    id: 'uredski',
    label: 'Uredski popis',
    description: 'Klasa, Stranka, Područje, Zaprimljeno, Obrađivač, Status',
    columns: ['rbr', 'klasa', 'stranka', 'podrucje', 'datum_zaprimanja', 'sluzbenik', 'status_ishod'],
    orientation: 'landscape',
  },
  {
    id: 'detaljni',
    label: 'Svi podaci',
    description: 'Potpuna evidencija sa svim stupcima',
    columns: [
      'rbr',
      'klasa',
      'urbroj',
      'stranka',
      'podrucje',
      'sluzbenik',
      'datum_zaprimanja',
      'datum_predaje_zalbe',
      'datum_rjesavanja',
      'trajanje',
      'zup_rok',
      'status_ishod',
      'napomena',
    ],
    orientation: 'landscape',
  },
];

export const DEFAULT_PRINT_EXPORT_CONFIG: PrintExportConfig = {
  columns: ['rbr', 'stranka', 'klasa', 'datum_zaprimanja'],
  sortBy: 'zaprimanje-desc',
  showSubtitle: true,
  showOfficialHeader: true,
  showSignatureBlock: false,
  orientation: 'portrait',
  fontSize: 'normal',
};

/**
 * Sortira predmete za ispis i Excel izvoz prema odabranom kriteriju.
 */
export function sortPredmetiForExport(
  predmeti: EnrichedPredmet[],
  sortBy: ReportSortOption
): EnrichedPredmet[] {
  const copy = [...predmeti];
  const compareIsoDates = (aIso: string, bIso: string, dir: 'asc' | 'desc'): number => {
    if (!aIso && !bIso) return 0;
    if (!aIso) return 1;
    if (!bIso) return -1;
    return dir === 'asc' ? aIso.localeCompare(bIso) : bIso.localeCompare(aIso);
  };

  copy.sort((a, b) => {
    switch (sortBy) {
      case 'zaprimanje-desc': {
        const cmp = compareIsoDates(
          normalizeDateToIso(a.datum_zaprimanja),
          normalizeDateToIso(b.datum_zaprimanja),
          'desc'
        );
        if (cmp !== 0) return cmp;
        return (a.klasa || '').localeCompare(b.klasa || '', 'hr', { numeric: true, sensitivity: 'base' });
      }
      case 'zaprimanje-asc': {
        const cmp = compareIsoDates(
          normalizeDateToIso(a.datum_zaprimanja),
          normalizeDateToIso(b.datum_zaprimanja),
          'asc'
        );
        if (cmp !== 0) return cmp;
        return (a.klasa || '').localeCompare(b.klasa || '', 'hr', { numeric: true, sensitivity: 'base' });
      }
      case 'stranka-asc': {
        return (a.stranka || '').localeCompare(b.stranka || '', 'hr', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      case 'klasa-asc': {
        return (a.klasa || '').localeCompare(b.klasa || '', 'hr', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      case 'klasa-desc': {
        return (b.klasa || '').localeCompare(a.klasa || '', 'hr', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      default:
        return 0;
    }
  });

  return copy;
}

/**
 * Vraća formatirani tekst ćelije za zadani stupac u prikazu za ispis / pregled.
 */
export function getPredmetExportCellText(
  p: EnrichedPredmet,
  columnId: ReportExportColumnId,
  rowIndex: number
): string {
  switch (columnId) {
    case 'rbr':
      return `${rowIndex + 1}.`;
    case 'stranka':
      return p.stranka || 'Nepoznata stranka';
    case 'klasa':
      return p.klasa || '—';
    case 'urbroj':
      return p.urbroj || '—';
    case 'podrucje':
      return getPodrucjeFullLabel(p.podrucje);
    case 'sluzbenik':
      return p.sluzbenik_ime || 'U mom radu';
    case 'datum_zaprimanja':
      return formatIsoDateHr(p.datum_zaprimanja) || '—';
    case 'datum_predaje_zalbe':
      return formatIsoDateHr(p.datum_predaje_zalbe) || '—';
    case 'datum_rjesavanja':
      return formatIsoDateHr(p.datum_rjesavanja || p.datum_slanja_na_potpis) || '—';
    case 'trajanje': {
      const duration = getPredmetDurationInfo(p);
      return duration.hasAppealDate ? `${duration.days} dana` : '—';
    }
    case 'zup_rok': {
      const duration = getPredmetDurationInfo(p);
      return duration.statusLabel;
    }
    case 'status_ishod':
      return (
        p.ishod ||
        (p.status === 'arhiviran'
          ? 'Arhiviran (A/A)'
          : p.faza === 'Na potpisu'
          ? 'Na potpisu'
          : 'U radu')
      );
    case 'napomena':
      return (p.napomena || '').replace(/\r?\n/g, ' ').trim() || '—';
    default:
      return '';
  }
}

function isoToExcelSerial(rawDate: string | undefined | null): number | null {
  const iso = normalizeDateToIso(rawDate);
  if (!iso) return null;
  const parts = iso.split('-');
  if (parts.length !== 3) return null;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return Math.round(Date.UTC(y, m - 1, d) / 86400000 + 25569);
}

/**
 * Izvozi filtrirani i prilagođeni popis predmeta u izvornu Microsoft Excel (.xlsx) radnu knjigu
 * s odabranim stupcima, auto-širinom stupaca, ispravnim datumima i aktivnim AutoFilterom.
 */
export function exportPredmetiToExcel(
  predmeti: EnrichedPredmet[],
  options: {
    columns: ReportExportColumnId[];
    sortBy: ReportSortOption;
    title: string;
    subtitle?: string;
    filename?: string;
  }
): void {
  const activeColumns = (options.columns.length > 0
    ? options.columns
    : DEFAULT_PRINT_EXPORT_CONFIG.columns
  ).filter((colId) => REPORT_EXPORT_COLUMNS_MAP.has(colId));

  const sorted = sortPredmetiForExport(predmeti, options.sortBy);
  const headers = activeColumns.map((colId) => REPORT_EXPORT_COLUMNS_MAP.get(colId)!.header);

  const ws: XLSX.WorkSheet = XLSX.utils.aoa_to_sheet([headers]);

  const maxLens = headers.map((h) => h.length);

  sorted.forEach((p, rowIdx) => {
    const excelRow = rowIdx + 1;
    const duration = getPredmetDurationInfo(p);

    activeColumns.forEach((colId, colIdx) => {
      const cellRef = XLSX.utils.encode_cell({ r: excelRow, c: colIdx });
      const meta = REPORT_EXPORT_COLUMNS_MAP.get(colId)!;
      let cellObj: XLSX.CellObject;
      let displayLen = 0;

      if (colId === 'rbr') {
        const val = rowIdx + 1;
        cellObj = { t: 'n', v: val };
        displayLen = String(val).length;
      } else if (colId === 'trajanje') {
        if (duration.hasAppealDate) {
          cellObj = { t: 'n', v: duration.days };
          displayLen = String(duration.days).length;
        } else {
          cellObj = { t: 's', v: '' };
          displayLen = 0;
        }
      } else if (
        colId === 'datum_zaprimanja' ||
        colId === 'datum_predaje_zalbe' ||
        colId === 'datum_rjesavanja'
      ) {
        const rawDate =
          colId === 'datum_zaprimanja'
            ? p.datum_zaprimanja
            : colId === 'datum_predaje_zalbe'
            ? p.datum_predaje_zalbe
            : p.datum_rjesavanja || p.datum_slanja_na_potpis;
        const serial = isoToExcelSerial(rawDate);
        if (serial !== null) {
          cellObj = { t: 'n', v: serial, z: 'dd.mm.yyyy.' };
          displayLen = 11;
        } else {
          cellObj = { t: 's', v: '' };
          displayLen = 0;
        }
      } else {
        let textVal = '';
        switch (colId) {
          case 'stranka':
            textVal = (p.stranka || '').replace(/\r?\n/g, ' ').trim();
            break;
          case 'klasa':
            textVal = (p.klasa || '').replace(/\r?\n/g, ' ').trim();
            break;
          case 'urbroj':
            textVal = (p.urbroj || '').replace(/\r?\n/g, ' ').trim();
            break;
          case 'podrucje':
            textVal = getPodrucjeFullLabel(p.podrucje);
            break;
          case 'sluzbenik':
            textVal = (p.sluzbenik_ime || 'U mom radu').trim();
            break;
          case 'zup_rok':
            textVal = duration.statusLabel;
            break;
          case 'status_ishod':
            textVal =
              p.ishod ||
              (p.status === 'arhiviran'
                ? 'Arhiviran (A/A)'
                : p.faza === 'Na potpisu'
                ? 'Na potpisu'
                : 'U radu');
            break;
          case 'napomena':
            textVal = (p.napomena || '').replace(/\r?\n/g, ' ').trim();
            break;
        }
        cellObj = { t: 's', v: textVal };
        displayLen = textVal.length;
      }

      ws[cellRef] = cellObj;
      if (displayLen > maxLens[colIdx]) {
        maxLens[colIdx] = Math.min(displayLen, meta.maxWidth);
      }
    });
  });

  const lastRowIdx = Math.max(0, sorted.length);
  const lastColIdx = Math.max(0, activeColumns.length - 1);
  ws['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: lastRowIdx, c: lastColIdx },
  });

  ws['!cols'] = activeColumns.map((colId, idx) => {
    const meta = REPORT_EXPORT_COLUMNS_MAP.get(colId)!;
    const width = Math.min(meta.maxWidth, Math.max(meta.minWidth, maxLens[idx] + 4));
    return { wch: width };
  });

  ws['!rows'] = [{ hpt: 24 }];
  ws['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(1, sorted.length), c: lastColIdx },
    }),
  };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Popis predmeta');

  const now = new Date();
  const metaRows: (string | number)[][] = [
    ['Naslov', options.title],
    ['Filteri i razdoblje', options.subtitle || 'Svi prikazani predmeti'],
    ['Ukupno predmeta', sorted.length],
    [
      'Datum i vrijeme izvoza',
      `${now.toLocaleDateString('hr-HR')} u ${now.toLocaleTimeString('hr-HR')}`,
    ],
  ];
  const metaWs = XLSX.utils.aoa_to_sheet(metaRows);
  metaWs['!cols'] = [{ wch: 24 }, { wch: 64 }];
  XLSX.utils.book_append_sheet(wb, metaWs, 'Podaci o izvješću');

  const fallbackName = `Popis_predmeta_${now.toISOString().split('T')[0]}.xlsx`;
  const rawName = (options.filename || fallbackName).replace(/[/\\?%*:|"<>]/g, '_');
  const finalFilename = rawName.toLowerCase().endsWith('.xlsx') ? rawName : `${rawName}.xlsx`;

  XLSX.writeFile(wb, finalFilename);
}
