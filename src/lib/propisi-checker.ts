if (typeof (process as any).loadEnvFile === 'function') {
  try {
    (process as any).loadEnvFile('.env.local');
  } catch {}
}

import * as cheerio from 'cheerio';
import { supabaseServer } from '@/lib/supabase-server';
import { supabase as supabaseClient } from '@/lib/supabase';
import fs from 'fs/promises';
import path from 'path';
import { PROPISI_LIST, PropisDef } from '@/lib/propisi-config';
import { readCustomPropisi } from '@/lib/propisi-custom-store';

const SB_STATUS_KEY = 'PROPISI_STATUS_REPORT';
const SB_STATUS_CATEGORY = 'SYSTEM_PROPISI_STATUS';
const SB_NN_OVERRIDES_KEY = 'PROPISI_NN_OVERRIDES';
const FETCH_TIMEOUT_MS = 12000;
const CHECK_CONCURRENCY = 6;

function getDb() {
  return supabaseServer || supabaseClient;
}

export type PropisCheckStatus = 'AZURNO' | 'ZASTARJELO' | 'UPOZORENJE' | 'NIJE_PROVJERENO';

export interface PropisCheckResult {
  kratica: string;
  naziv: string;
  dbClanciCount: number;
  liveClanciCount: number | null;
  bazaNn: string;
  liveNn: string;
  naSnaziOd: string;
  missingNn: string[];
  extraInBazaNn: string[];
  articleCountMismatch: boolean;
  status: PropisCheckStatus;
  napomena: string;
  provjeraUrl: string;
  canAutoSync: boolean;
}

export interface PropisiStatusFile {
  checkedAt: string;
  portalInfo?: string;
  totalArticlesInDb: number;
  allUpToDate: boolean;
  outdatedCount: number;
  warningCount?: number;
  unverifiedCount?: number;
  verifiedCount?: number;
  results: PropisCheckResult[];
}

interface CheckSourceDef {
  type: 'law_page' | 'podzakonski_page' | 'pp_index';
  url: string;
  fullTextUrl?: string;
  matchTitle?: string;
}

const CHECK_SOURCES: Record<string, CheckSourceDef> = {
  // 1. Opći upravni propisi
  ZUP: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/65/zakon-o-opcem-upravnom-postupku',
  },
  ZUS: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/101/zakon-o-upravnim-sporovima',
  },
  UUP: {
    type: 'podzakonski_page',
    url: 'https://www.zakon.hr/c/podzakonski-propis/49213/nn-75-2021-%282.7.2021.%29%2C-uredba-o-uredskom-poslovanju',
  },
  UTUP: {
    type: 'pp_index',
    url: 'https://www.zakon.hr/cms.htm?id=54724',
    fullTextUrl:
      'https://www.zakon.hr/c/podzakonski-propis/55507/nn-156-2022-%2830.12.2022.%29%2C-uredba-o-tarifi-upravnih-pristojbi',
    matchTitle: 'Uredba o Tarifi upravnih pristojbi',
  },
  ZSDU: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/221/zakon-o-sustavu-drzavne-uprave',
  },
  ZPPI: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/126/zakon-o-pravu-na-pristup-informacijama',
  },
  ZIPBP: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/3646/zakon-o-instrumentima-politike-boljih-propisa',
  },
  'U-MPBP': {
    type: 'podzakonski_page',
    url: 'https://www.zakon.hr/c/podzakonski-propis/59683/nn-19-2024-%2816.2.2024.%29%2C-uredba-o-metodologiji-i-postupku-provedbe-instrumenata-politike-boljih-propisa',
  },

  // 2. Vodno pravo i naknade
  ZOV: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/124/zakon-o-vodama',
  },
  ZFVG: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/238/zakon-o-financiranju-vodnoga-gospodarstva',
  },
  ZVU: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/2105/zakon-o-vodnim-uslugama',
  },
  'U-NUV': {
    type: 'pp_index',
    url: 'https://www.zakon.hr/cms.htm?id=14693',
    matchTitle: 'Uredba o visini naknade za uređenje voda',
  },
  'P-NUV': {
    type: 'pp_index',
    url: 'https://www.zakon.hr/cms.htm?id=14693',
    matchTitle: 'Pravilnik o obračunu i naplati naknade za uređenje voda',
  },
  'U-NZZV': {
    type: 'pp_index',
    url: 'https://www.zakon.hr/cms.htm?id=14693',
    matchTitle: 'Uredba o visini naknade za zaštitu voda',
  },

  // 3. Gradnja, prostor i ozakonjenje
  ZG: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/690/zakon-o-gradnji',
  },
  ZKG: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/319/zakon-o-komunalnom-gospodarstvu',
  },
  ZPNIZ: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/486/zakon-o-postupanju-s-nezakonito-izgradenim-zgradama',
  },
  'P-POVRŠINA': {
    type: 'podzakonski_page',
    url: 'https://www.zakon.hr/c/podzakonski-propis/673558/pravilnik-o-nacinu-obracuna-povrsine-i-obujma-u-projektima-zgrada-procisceni',
  },
  'P-JEDNOSTAVNE': {
    type: 'podzakonski_page',
    url: 'https://www.zakon.hr/c/podzakonski-propis/39305/pravilnik-o-jednostavnim-i-drugim-gradevinama-i-radovima-%E2%80%93-procisceni-tekst-v2-2019',
  },

  // 4. Porezi i pristojbe
  OPZ: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/100/opci-porezni-zakon',
  },

  // 5. Građansko, stvarno i zemljišnoknjižno pravo
  ZOO: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/75/zakon-o-obveznim-odnosima',
  },
  ZV: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/241/zakon-o-vlasnistvu-i-drugim-stvarnim-pravima',
  },
  OZ: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/74/ovrsni-zakon',
  },
  ZN: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/87/zakon-o-nasljedivanju',
  },
  ZZK: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/103/zakon-o-zemljisnim-knjigama',
  },
  'ZKP-POSLOVNIK': {
    type: 'podzakonski_page',
    url: 'https://www.zakon.hr/c/podzakonski-propis/536515/pravilnik-o-unutarnjem-ustroju%2C-vodenju-zemljisnih-knjiga-i-obavljanju-drugih-poslova-u-zemljisnoknjiznim-odjelima-sudova-%28zemljisnoknjizni-poslovnik%29-%E2%80%93-procisceni-tekst',
  },

  // 6. Promet, infrastruktura i posebni propisi
  ZZP: {
    type: 'law_page',
    url: 'https://www.zakon.hr/z/177/zakon-o-zracnom-prometu',
  },
};

function resolveCheckSource(propis: PropisDef): CheckSourceDef | null {
  if (CHECK_SOURCES[propis.kratica]) {
    return CHECK_SOURCES[propis.kratica];
  }
  const url = propis.url?.trim() || '';
  if (/^https?:\/\/(?:www\.)?zakon\.hr\/z\/\d+/i.test(url)) {
    return { type: 'law_page', url };
  }
  if (/^https?:\/\/(?:www\.)?zakon\.hr\/c\/podzakonski-propis\/\d+/i.test(url)) {
    return { type: 'podzakonski_page', url };
  }
  return null;
}

/**
 * Izvlači normalizirani popis NN brojeva (npr. "75/2021" -> "75/21", "06/24" -> "6/24").
 */
function extractNnList(nnString: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const regex = /\b(\d{1,3})\/(\d{2}|\d{4})\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(nnString)) !== null) {
    const num = String(parseInt(match[1], 10));
    const year = match[2].slice(-2);
    const key = `${num}/${year}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  return result;
}

/**
 * Dohvaća HTML s per-run deduplikacijom (nikad trajno keširano između pokretanja).
 */
function fetchHtml(url: string, runCache: Map<string, Promise<string>>): Promise<string> {
  const existing = runCache.get(url);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  })();

  runCache.set(url, promise);
  return promise;
}

function extractPortalUpdatedInfo($: cheerio.CheerioAPI): string {
  let info = '';
  $('p, div, span').each((_, el) => {
    if (info) return;
    const t = $(el).text().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (t.startsWith('Baza je ažurirana') && t.length < 130) {
      info = t;
    }
  });
  return info;
}

function countLiveArticles($: cheerio.CheerioAPI): number {
  let count = 0;
  $('#pretrazitekst .cms-block').each((_, el) => {
    const titleText = $(el).find('.cms-block-title-plain').text().trim();
    if (/^(?:Članak\s+\d+[a-z]?|Tar\.\s*br\.\s*\d+)\.?/i.test(titleText)) {
      count++;
    }
  });
  return count;
}

export async function fetchDbCounts(): Promise<Record<string, number>> {
  const db = getDb();
  const counts: Record<string, number> = {};
  let from = 0;
  const batchSize = 1000;

  while (true) {
    const { data, error } = await db
      .from('zakoni')
      .select('naziv_zakona')
      .range(from, from + batchSize - 1);

    if (error) throw new Error(`Greška pri čitanju baze propisa: ${error.message}`);
    if (!data || data.length === 0) break;

    for (const row of data) {
      counts[row.naziv_zakona] = (counts[row.naziv_zakona] || 0) + 1;
    }

    if (data.length < batchSize) break;
    from += batchSize;
  }

  return counts;
}

async function checkSinglePropis(
  propis: PropisDef,
  dbCounts: Record<string, number>,
  runCache: Map<string, Promise<string>>
): Promise<{ result: PropisCheckResult; portalUpdatedInfo: string }> {
  const source = resolveCheckSource(propis);
  const dbClanciCount = dbCounts[propis.naziv] || 0;

  if (!source) {
    return {
      result: {
        kratica: propis.kratica,
        naziv: propis.naziv,
        dbClanciCount,
        liveClanciCount: null,
        bazaNn: propis.nn,
        liveNn: propis.nn,
        naSnaziOd: '',
        missingNn: [],
        extraInBazaNn: [],
        articleCountMismatch: false,
        status: dbClanciCount > 0 ? 'NIJE_PROVJERENO' : 'ZASTARJELO',
        napomena:
          dbClanciCount > 0
            ? 'Lokalni / NN izvor (nije povezan s automatskom provjerom na zakon.hr)'
            : 'Propis nema spremljenih članaka u bazi!',
        provjeraUrl: propis.url || '',
        canAutoSync: false,
      },
      portalUpdatedInfo: '',
    };
  }

  let liveNn = '';
  let naSnaziOd = '';
  let liveClanciCount: number | null = null;
  let portalUpdatedInfo = '';
  let fetchErrorMsg = '';

  try {
    if (source.type === 'law_page') {
      const html = await fetchHtml(source.url, runCache);
      const $ = cheerio.load(html);

      portalUpdatedInfo = extractPortalUpdatedInfo($);
      $('p, div, span').each((_, el) => {
        const t = $(el).text().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        if (!liveNn && /^NN\s+\d{1,3}\/\d{2,4}/.test(t) && t.length < 220) {
          liveNn = t;
        }
        if (!naSnaziOd && /^na snazi od/i.test(t) && t.length < 100) {
          naSnaziOd = t;
        }
      });

      liveClanciCount = countLiveArticles($);
    } else if (source.type === 'podzakonski_page') {
      const html = await fetchHtml(source.url, runCache);
      const $ = cheerio.load(html);

      portalUpdatedInfo = extractPortalUpdatedInfo($);

      // 1. Pokušaj iz vrha teksta propisa (#pretrazitekst): npr. "PROČIŠĆENI TEKST (NN 81/97, ...)" ili "NN 90/10, 111/10, 55/12"
      $('#pretrazitekst p, #pretrazitekst div.cms-block-title-plain')
        .slice(0, 12)
        .each((_, el) => {
          if (liveNn) return;
          const t = $(el).text().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
          if (t.length > 220) return;
          const parenMatch = t.match(/\((NN\s+\d{1,3}\/\d{2,4}[^)]*)\)/i);
          if (parenMatch) {
            liveNn = parenMatch[1].replace(/,?\s*PROČIŠĆENI TEKST/i, '').trim();
            return;
          }
          if (/^NN\s+\d{1,3}\/\d{2,4}/i.test(t)) {
            liveNn = t;
          }
        });

      // 2. Fallback: h1 ili <title> (npr. "NN 75/2021 (2.7.2021.), Uredba o uredskom poslovanju")
      if (!liveNn) {
        const candidates = [
          ...$('h1')
            .map((_, el) => $(el).text().replace(/\s+/g, ' ').trim())
            .get(),
          $('title').text().replace(/\s+/g, ' ').trim(),
        ];
        for (const cand of candidates) {
          const m = cand.match(/\bNN\s+\d{1,3}\/\d{2,4}(?:[\s,]+\d{1,3}\/\d{2,4})*/i);
          if (m) {
            liveNn = m[0].trim();
            break;
          }
        }
      }

      // 3. Fallback: bilo koji kratki <p> koji počinje s "NN xx/yy"
      if (!liveNn) {
        $('p, div, span').each((_, el) => {
          if (liveNn) return;
          const t = $(el).text().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
          if (/^NN\s+\d{1,3}\/\d{2,4}/.test(t) && t.length < 200) {
            liveNn = t;
          }
        });
      }

      liveClanciCount = countLiveArticles($);
    } else {
      // pp_index (popis podzakonskih propisa na cms.htm?id=...)
      const html = await fetchHtml(source.url, runCache);
      const $ = cheerio.load(html);

      portalUpdatedInfo = extractPortalUpdatedInfo($);

      let bestMatchLength = Infinity;
      $('p, li, div').each((_, el) => {
        const t = $(el).text().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        if (
          source.matchTitle &&
          t.toLowerCase().includes(source.matchTitle.toLowerCase()) &&
          !t.toUpperCase().includes('PRESTALO VAŽITI') &&
          !t.toUpperCase().includes('PRESTAO VAŽITI') &&
          /\bNN\s+\d{1,3}\/\d{2,4}/i.test(t) &&
          t.length < 320 &&
          t.length < bestMatchLength
        ) {
          const parenMatch = t.match(/\((NN[^)]+)\)/i);
          if (parenMatch) {
            liveNn = parenMatch[1].replace(/,?\s*PROČIŠĆENI TEKST/i, '').trim();
            bestMatchLength = t.length;
          } else {
            const nnInline = t.match(/\bNN\s+\d{1,3}\/\d{2,4}(?:[\s,]+\d{1,3}\/\d{2,4})*/i);
            if (nnInline) {
              liveNn = nnInline[0].trim();
              bestMatchLength = t.length;
            }
          }
        }
      });

      if (source.fullTextUrl) {
        try {
          const fullHtml = await fetchHtml(source.fullTextUrl, runCache);
          const $full = cheerio.load(fullHtml);
          liveClanciCount = countLiveArticles($full);
        } catch {
          // Ne rušimo provjeru NN broja ako dohvat punog teksta nije uspio
        }
      }
    }
  } catch (err: any) {
    fetchErrorMsg = err?.message || 'Nepoznata mrežna greška';
    console.warn(`Provjera za ${propis.kratica} nije uspjela dohvatiti ${source.url}: ${fetchErrorMsg}`);
  }

  const bazaNnList = extractNnList(propis.nn);
  const liveNnList = extractNnList(liveNn);

  const missingNn = liveNnList.filter((x) => !bazaNnList.includes(x));
  const extraInBazaNn = bazaNnList.filter((x) => !liveNnList.includes(x));

  const articleCountMismatch =
    dbClanciCount === 0 ||
    (liveClanciCount !== null && liveClanciCount > 0 && Math.abs(dbClanciCount - liveClanciCount) > 5);

  let status: PropisCheckStatus = 'AZURNO';
  const napomene: string[] = [];

  if (dbClanciCount === 0) {
    status = 'ZASTARJELO';
    napomene.push('Propis nema spremljenih članaka u bazi!');
  } else if (fetchErrorMsg) {
    status = 'UPOZORENJE';
    napomene.push(`Provjera na zakon.hr nije uspjela (${fetchErrorMsg}).`);
  } else if (liveNnList.length === 0) {
    status = 'UPOZORENJE';
    napomene.push('Nije moguće očitati NN oznaku s portala zakon.hr.');
  } else if (missingNn.length > 0 && extraInBazaNn.length > 0) {
    status = 'ZASTARJELO';
    napomene.push(
      `Donesen novi propis ili izmjena (na snazi: NN ${liveNnList.join(', ')}; u bazi: NN ${bazaNnList.join(', ')})`
    );
  } else if (missingNn.length > 0) {
    status = 'ZASTARJELO';
    napomene.push(`Dostupne nove izmjene u NN: NN ${missingNn.join(', ')}`);
  } else {
    status = 'AZURNO';
    napomene.push('Propis je usklađen s važećim objavama u Narodnim novinama');
    if (articleCountMismatch && liveClanciCount) {
      napomene.push(`(u bazi: ${dbClanciCount} čl., zakon.hr: ${liveClanciCount} čl.)`);
    }
  }

  // Auto-sync je siguran za slobodne zakone (law_page) ili nezaštićene podzakonske stranice koje stvarno vraćaju većinu članaka
  const hasUsableLiveText =
    source.type === 'law_page'
      ? liveClanciCount === null || liveClanciCount >= 5
      : liveClanciCount !== null &&
        liveClanciCount >= Math.max(5, Math.floor(dbClanciCount * 0.5));
  const canAutoSync =
    (source.type === 'law_page' || source.type === 'podzakonski_page' || Boolean(source.fullTextUrl)) &&
    hasUsableLiveText;

  return {
    result: {
      kratica: propis.kratica,
      naziv: propis.naziv,
      dbClanciCount,
      liveClanciCount,
      bazaNn: propis.nn,
      liveNn: liveNn ? `NN ${liveNnList.join(', ')}` : '',
      naSnaziOd,
      missingNn,
      extraInBazaNn,
      articleCountMismatch,
      status,
      napomena: napomene.join(' '),
      provjeraUrl: source.fullTextUrl || source.url,
      canAutoSync,
    },
    portalUpdatedInfo,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

async function saveStoredPropisiStatus(report: PropisiStatusFile): Promise<void> {
  const jsonText = JSON.stringify(report, null, 2);

  // 1. Primarna pohrana u Supabase (radi i na Vercelu i lokalno, bez EROFS problema)
  try {
    const db = getDb();
    const { data: existing } = await db
      .from('pravna_praksa')
      .select('id')
      .eq('naslov', SB_STATUS_KEY)
      .maybeSingle();

    if (existing?.id) {
      const { error } = await db
        .from('pravna_praksa')
        .update({ sadrzaj: jsonText, kategorija: SB_STATUS_CATEGORY })
        .eq('id', existing.id);
      if (error) {
        console.error('Supabase update (PROPISI_STATUS_REPORT) greška:', error.message);
      }
    } else {
      const { error } = await db.from('pravna_praksa').insert({
        naslov: SB_STATUS_KEY,
        kategorija: SB_STATUS_CATEGORY,
        sadrzaj: jsonText,
      });
      if (error) {
        console.error('Supabase insert (PROPISI_STATUS_REPORT) greška:', error.message);
      }
    }
  } catch (err: any) {
    console.warn(`Neuspješno spremanje statusa propisa u Supabase: ${err?.message || err}`);
  }

  // 2. Lokalni fallback zapis (na Vercelu je read-only EROFS pa grešku sigurno ignoriramo)
  const statusFilePath = path.join(process.cwd(), 'src', 'data', 'propisi-status.json');
  try {
    await fs.mkdir(path.dirname(statusFilePath), { recursive: true });
    await fs.writeFile(statusFilePath, jsonText, 'utf-8');
  } catch {
    // EROFS na Vercelu je očekivan — primarni zapis je u Supabaseu
  }
}

export async function readPropisiNnOverrides(): Promise<Record<string, string>> {
  let fileOverrides: Record<string, string> = {};
  const overridePath = path.join(process.cwd(), 'src', 'data', 'propisi-nn-overrides.json');
  try {
    const raw = await fs.readFile(overridePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      fileOverrides = parsed as Record<string, string>;
    }
  } catch {
    fileOverrides = {};
  }

  try {
    const db = getDb();
    const { data, error } = await db
      .from('pravna_praksa')
      .select('sadrzaj')
      .eq('naslov', SB_NN_OVERRIDES_KEY)
      .maybeSingle();

    if (!error && data?.sadrzaj) {
      const dbOverrides = JSON.parse(data.sadrzaj) as Record<string, string>;
      if (dbOverrides && typeof dbOverrides === 'object') {
        return { ...fileOverrides, ...dbOverrides };
      }
    }
  } catch (err: any) {
    console.warn(`Supabase readPropisiNnOverrides fallback na lokalno: ${err?.message || err}`);
  }

  return fileOverrides;
}

export async function upsertPropisNnOverride(
  naziv: string,
  nn: string
): Promise<Record<string, string>> {
  const cleanNaziv = naziv.trim();
  const cleanNn = nn.trim();
  const current = await readPropisiNnOverrides();
  if (!cleanNaziv || !cleanNn) return current;

  const next: Record<string, string> = {
    ...current,
    [cleanNaziv]: cleanNn,
  };
  const jsonText = JSON.stringify(next, null, 2);

  try {
    const db = getDb();
    const { data: existing } = await db
      .from('pravna_praksa')
      .select('id')
      .eq('naslov', SB_NN_OVERRIDES_KEY)
      .maybeSingle();

    if (existing?.id) {
      await db
        .from('pravna_praksa')
        .update({ sadrzaj: jsonText, kategorija: SB_STATUS_CATEGORY })
        .eq('id', existing.id);
    } else {
      await db.from('pravna_praksa').insert({
        naslov: SB_NN_OVERRIDES_KEY,
        kategorija: SB_STATUS_CATEGORY,
        sadrzaj: jsonText,
      });
    }
  } catch (err: any) {
    console.warn(`Neuspješno spremanje NN override-a u Supabase: ${err?.message || err}`);
  }

  try {
    const overridePath = path.join(process.cwd(), 'src', 'data', 'propisi-nn-overrides.json');
    await fs.mkdir(path.dirname(overridePath), { recursive: true });
    await fs.writeFile(overridePath, jsonText, 'utf-8');
  } catch {
    // EROFS na Vercelu je očekivan
  }

  return next;
}

export function getCheckUrlForPropis(propis: PropisDef): string | null {
  const source = resolveCheckSource(propis);
  if (!source) return propis.url || null;
  return source.fullTextUrl || source.url;
}

export async function runPropisiCheck(): Promise<PropisiStatusFile> {
  const [dbCounts, customPropisi, nnOverrides] = await Promise.all([
    fetchDbCounts(),
    readCustomPropisi(),
    readPropisiNnOverrides(),
  ]);
  const totalInDb = Object.values(dbCounts).reduce((a, b) => a + b, 0);

  const builtInWithOverrides: PropisDef[] = PROPISI_LIST.map((p) =>
    nnOverrides[p.naziv] ? { ...p, nn: nnOverrides[p.naziv] } : p
  );

  const allPropisi: PropisDef[] = [
    ...builtInWithOverrides,
    ...customPropisi
      .filter((cp) => !PROPISI_LIST.some((p) => p.naziv === cp.naziv))
      .map((cp) => (nnOverrides[cp.naziv] ? { ...cp, nn: nnOverrides[cp.naziv] } : cp)),
  ];

  // Per-run cache: svaka ručna provjera uvijek povlači svježi HTML sa zakon.hr
  const runCache = new Map<string, Promise<string>>();

  const checked = await mapWithConcurrency(allPropisi, CHECK_CONCURRENCY, (propis) =>
    checkSinglePropis(propis, dbCounts, runCache)
  );

  let globalPortalInfo = '';
  const results: PropisCheckResult[] = [];
  for (const item of checked) {
    if (item.portalUpdatedInfo && !globalPortalInfo) {
      globalPortalInfo = item.portalUpdatedInfo;
    }
    results.push(item.result);
  }

  const outdatedCount = results.filter((r) => r.status === 'ZASTARJELO').length;
  const warningCount = results.filter((r) => r.status === 'UPOZORENJE').length;
  const unverifiedCount = results.filter((r) => r.status === 'NIJE_PROVJERENO').length;
  const verifiedCount = results.length - unverifiedCount;

  const report: PropisiStatusFile = {
    checkedAt: new Date().toISOString(),
    portalInfo: globalPortalInfo || 'Narodne novine / zakon.hr',
    totalArticlesInDb: totalInDb,
    allUpToDate: outdatedCount === 0 && warningCount === 0,
    outdatedCount,
    warningCount,
    unverifiedCount,
    verifiedCount,
    results,
  };

  await saveStoredPropisiStatus(report);

  return report;
}

export async function readStoredPropisiStatus(): Promise<PropisiStatusFile | null> {
  let dbStatus: PropisiStatusFile | null = null;
  let fileStatus: PropisiStatusFile | null = null;

  // 1. Pokušaj pročitati najnoviji status iz Supabasea
  try {
    const db = getDb();
    const { data, error } = await db
      .from('pravna_praksa')
      .select('sadrzaj')
      .eq('naslov', SB_STATUS_KEY)
      .maybeSingle();

    if (!error && data?.sadrzaj) {
      dbStatus = JSON.parse(data.sadrzaj) as PropisiStatusFile;
    }
  } catch (err: any) {
    console.warn(`Supabase readStoredPropisiStatus fallback na lokalno: ${err?.message || err}`);
  }

  // 2. Pročitaj lokalni fallback JSON
  try {
    const filePath = path.join(process.cwd(), 'src', 'data', 'propisi-status.json');
    const raw = await fs.readFile(filePath, 'utf-8');
    fileStatus = JSON.parse(raw) as PropisiStatusFile;
  } catch {
    fileStatus = null;
  }

  if (dbStatus && fileStatus) {
    const dbTime = Date.parse(dbStatus.checkedAt || '') || 0;
    const fileTime = Date.parse(fileStatus.checkedAt || '') || 0;
    return dbTime >= fileTime ? dbStatus : fileStatus;
  }

  return dbStatus || fileStatus;
}
