import * as cheerio from 'cheerio';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { supabaseServer } from './supabase-server';
import { supabase as supabaseClient } from './supabase';
import type { PropisDef } from './propisi-config';
import {
  upsertPropisStructure,
  type StructureEntry,
} from './propisi-custom-store';

export interface ParsedPropisArticle {
  clanak_broj: string;
  tekst: string;
  naslov?: string;
  struktura?: string;
  dio?: string;
  glava?: string;
  poglavlje?: string;
  odjeljak?: string;
}

export interface ParsedPropisDraft {
  naziv: string;
  kratica: string;
  tip: PropisDef['tip'];
  podrucje: PropisDef['podrucje'];
  nn: string;
  opis: string;
  url?: string;
  izvorTip: 'narodne-novine' | 'zakon.hr' | 'datoteka' | 'tekst';
  articles: ParsedPropisArticle[];
}

const ARTICLE_RE = /^Članak\s+(\d+)\.?\s*([a-zA-Zčćžšđ]{0,3})\.?$/i;

const DIO_COMPACT_MAP: Record<string, string> = {
  DIOPRVI: 'DIO PRVI',
  DIODRUGI: 'DIO DRUGI',
  DIOTREĆI: 'DIO TREĆI',
  DIOTRECI: 'DIO TREĆI',
  DIOČETVRTI: 'DIO ČETVRTI',
  DIOCETVRTI: 'DIO ČETVRTI',
  DIOPETI: 'DIO PETI',
  DIOŠESTI: 'DIO ŠESTI',
  DIOSESTI: 'DIO ŠESTI',
  DIOSEDMI: 'DIO SEDMI',
  DIOOSMI: 'DIO OSMI',
  DIODEVETI: 'DIO DEVETI',
  DIODESETI: 'DIO DESETI',
};

const SIGNATURE_RE =
  /^(?:Klasa:|Urbroj:|Zagreb,\s*\d|HRVATSKI\s+SABOR\b|VLADA\s+REPUBLIKE\s+HRVATSKE\b|PREDSJEDNIK\b|MINISTAR\b|MINISTRICA\b)/i;

const STRUCTURE_START_RE =
  /^(?:DIO\s+[A-ZČĆŽŠĐa-zčćžšđ]+|PRVI\s+DIO|DRUGI\s+DIO|TREĆI\s+DIO|ČETVRTI\s+DIO|PETI\s+DIO|ŠESTI\s+DIO|SEDMI\s+DIO|OSMI\s+DIO|DEVETI\s+DIO|DESETI\s+DIO|GLAVA\s+[IVXLCDM\d]+|POGLAVLJE\s+[IVXLCDM\d]+|ODJELJAK\s+[A-Z\d]+|[IVXLCDM]+\.\s+[A-ZČĆŽŠĐ\s]{3,}|\d+\.\s+[A-ZČĆŽŠĐ\s]{4,})/i;

function cleanSpaces(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

function cleanStructureText(s: string): string {
  return s.replace(/[ \t\u00a0]+/g, ' ').replace(/\n+/g, ' – ').trim();
}

function normalizeArticleLabel(num: string, suffix = ''): string {
  const n = parseInt(num, 10);
  const suf = suffix.toLowerCase();
  return suf ? `Članak ${n}.${suf}` : `Članak ${n}.`;
}

function isSubStructureHeading(text: string): boolean {
  return /^(?:DIO\s+|GLAVA\s+|POGLAVLJE\s+|ODJELJAK\s+|ČLANAK\s+\d)/i.test(text);
}

/** Pretvori SVE VELIKA SLOVA naslova propisa iz NN-a u čitljiv oblik */
function normalizePropisTitle(raw: string): string {
  const cleaned = cleanSpaces(raw)
    .replace(/^ZAKON\s+/i, 'Zakon ')
    .replace(/^UREDB[UA]\s+/i, 'Uredba ')
    .replace(/^PRAVILNIK\s+/i, 'Pravilnik ')
    .replace(/^ODLUK[AU]\s+/i, 'Odluka ')
    .replace(/^POSLOVNIK\s+/i, 'Poslovnik ');

  // Ako je ostatak teksta potpuno u velikim slovima, pretvori ga u mala (osim prvog slova i kratica)
  const letters = cleaned.replace(/[^a-zA-ZčćžšđČĆŽŠĐ]/g, '');
  const upperLetters = cleaned.replace(/[^A-ZČĆŽŠĐ]/g, '');
  if (letters.length > 8 && upperLetters.length / letters.length > 0.75) {
    const lowered = cleaned.toLowerCase();
    return (
      lowered.charAt(0).toUpperCase() +
      lowered
        .slice(1)
        .replace(/\brepublike\s+hrvatske\b/gi, 'Republike Hrvatske')
        .replace(/\bhrvatsk(?:i|oga|og)\s+sabor\w*/gi, (m) => m.charAt(0).toUpperCase() + m.slice(1))
        .replace(/\bvlade\s+republike\s+hrvatske\b/gi, 'Vlade Republike Hrvatske')
        .replace(/\beuropske\s+unije\b/gi, 'Europske unije')
        .replace(/\boecd\b/gi, 'OECD')
        .replace(/\bpdv\b/gi, 'PDV')
        .replace(/\boib\b/gi, 'OIB')
    );
  }
  return cleaned;
}

export function inferTipFromTitle(naziv: string): PropisDef['tip'] {
  const lower = naziv.toLowerCase();
  if (lower.includes('uredb')) return 'Uredba';
  if (lower.includes('pravilnik') || lower.includes('poslovnik')) return 'Pravilnik';
  if (lower.includes('pravil') && !lower.includes('pravilnik')) return 'Pravila';
  return 'Zakon';
}

export function inferKraticaFromTitle(naziv: string, tip: PropisDef['tip']): string {
  const stopWords = new Set(['o', 'u', 'i', 's', 'sa', 'za', 'na', 'od', 'do', 'po', 'iz', 'te', 'ili', 'u']);
  const words = naziv
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !stopWords.has(w.toLowerCase()));

  if (words.length === 0) return 'PROPIS';

  const initials = words
    .map((w) => w[0].toUpperCase())
    .join('')
    .slice(0, 6);

  if (tip === 'Uredba' && !initials.startsWith('U-')) {
    return `U-${initials.replace(/^U/, '').slice(0, 5) || 'AKT'}`;
  }
  if (tip === 'Pravilnik' && !initials.startsWith('P-')) {
    return `P-${initials.replace(/^P/, '').slice(0, 6) || 'AKT'}`;
  }
  return initials;
}

export function inferPodrucjeFromTitle(naziv: string): PropisDef['podrucje'] {
  const lower = naziv.toLowerCase();
  if (/vod[aeiou]|naknad.*vod|vodnog|vodnih|vodnoga/.test(lower)) {
    return 'Vodno pravo i naknade';
  }
  if (/gradnj|građev|prostor|ozakonjen|komunal|arhitekt/.test(lower)) {
    return 'Gradnja, prostor i ozakonjenje';
  }
  if (/porez|pristojb|trošarin|carin|fiskal/.test(lower)) {
    return 'Porezi i pristojbe';
  }
  if (/vlasništv|stvarn|obvezn|ovrš|nasljeđ|zemljišn|parnič|stečaj/.test(lower)) {
    return 'Građansko, stvarno i zemljišnoknjižno pravo';
  }
  if (/promet|zračn|cest|pomor|željezn|energ|elektronič.*komunik/.test(lower)) {
    return 'Promet, infrastruktura i posebni propisi';
  }
  return 'Opći upravni propisi';
}

export function inferNnFromUrl(url?: string): string {
  if (!url) return '';
  // narodne-novine.nn.hr/clanci/sluzbeni/2023_12_155_2360.html
  const mNn = url.match(/clanci\/sluzbeni\/(\d{4})_\d{2}_(\d+)_\d+/i);
  if (mNn) {
    return `NN ${parseInt(mNn[2], 10)}/${mNn[1].slice(2)}`;
  }
  // narodne-novine.nn.hr/eli/sluzbeni/2023/155/2360
  const mEli = url.match(/eli\/sluzbeni\/(\d{4})\/(\d+)\/\d+/i);
  if (mEli) {
    return `NN ${parseInt(mEli[2], 10)}/${mEli[1].slice(2)}`;
  }
  // zakon.hr/c/podzakonski-propis/.../nn-75-2021-...
  const mZhr = url.match(/nn-(\d+)-(\d{4})/i);
  if (mZhr) {
    return `NN ${parseInt(mZhr[1], 10)}/${mZhr[2].slice(2)}`;
  }
  return '';
}

function stripTrailingSignature(text: string): string {
  const lines = text.split('\n');
  const sigIdx = lines.findIndex((l) => SIGNATURE_RE.test(l.trim()));
  if (sigIdx !== -1) {
    return lines.slice(0, sigIdx).join('\n').trim();
  }
  return text.trim();
}

interface ParagraphItem {
  cls: string;
  text: string;
}

function extractNnParagraphs(html: string): ParagraphItem[] {
  const $ = cheerio.load(html);
  const root = $('.sl-content').first();
  const scope = root.length > 0 ? root : $('body');
  const out: ParagraphItem[] = [];

  scope.find('p, td').each((_, el) => {
    if (el.tagName === 'p' && $(el).parents('td').length > 0) return;
    const innerHtml = $(el).html() || '';
    const text = cheerio
      .load(`<div>${innerHtml.replace(/<br\s*\/?>/gi, '\n')}</div>`)('div')
      .text()
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/\n\s+/g, '\n')
      .trim();
    if (!text) return;
    out.push({ cls: ($(el).attr('class') || '').trim(), text });
  });

  return out;
}

/**
 * Parser za službeni HTML s narodne-novine.nn.hr
 * Prepoznaje DIO / GLAVA / POGLAVLJE / ODJELJAK, rimske oznake (I. OPĆA ODREDBA),
 * naslove članaka, čisti potpisni blok i po potrebi izdvaja PRILOG 1..N.
 */
export function parseNarodneNovineHtml(html: string, url?: string): ParsedPropisDraft {
  const $ = cheerio.load(html);
  const paras = extractNnParagraphs(html);

  // 1. Izdvoji naziv propisa iz naslova stranice ili zaglavlja akta
  let detectedTitle = '';
  const pageTitle = cleanSpaces($('title').text()).replace(/\s*[-–|]\s*Narodne novine.*$/i, '').trim();
  if (pageTitle && /^(?:Zakon|Uredba|Pravilnik|Odluka|Poslovnik|Jedinstvena|Pravila)/i.test(pageTitle)) {
    detectedTitle = pageTitle;
  }

  if (!detectedTitle) {
    for (let i = 0; i < Math.min(paras.length, 12); i++) {
      const t = paras[i].text.trim();
      if (/^(?:ZAKON|UREDBU|UREDBA|PRAVILNIK|ODLUKU|ODLUKA|POSLOVNIK)$/i.test(t) && paras[i + 1]) {
        const typeWord = t.replace(/UREDBU/i, 'UREDBA').replace(/ODLUKU/i, 'ODLUKA');
        detectedTitle = normalizePropisTitle(`${typeWord} ${paras[i + 1].text.trim()}`);
        break;
      }
      if (/^(?:ZAKON|UREDBA|PRAVILNIK|ODLUKA)\s+O\s+/i.test(t)) {
        detectedTitle = normalizePropisTitle(t);
        break;
      }
    }
  }

  // 2. Raščlani članke i eventualne priloge
  const articles: ParsedPropisArticle[] = [];
  let current: ParsedPropisArticle | null = null;
  let currentDio = '';
  let currentGlava = '';
  let currentPoglavlje = '';
  let currentOdjeljak = '';
  let pendingCaption = '';
  let inLawBody = false;
  let afterSignatureIdx = -1;

  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    const trimmed = p.text.trim();
    const m = trimmed.match(ARTICLE_RE);

    if (m) {
      inLawBody = true;
      if (current) {
        current.tekst = stripTrailingSignature(current.tekst);
        articles.push(current);
      }

      const breadcrumbs = [currentDio, currentGlava, currentPoglavlje, currentOdjeljak]
        .filter(Boolean)
        .join(' › ');

      current = {
        clanak_broj: normalizeArticleLabel(m[1], m[2]),
        naslov: pendingCaption || undefined,
        struktura: breadcrumbs || undefined,
        dio: currentDio || undefined,
        glava: currentGlava || undefined,
        poglavlje: currentPoglavlje || undefined,
        odjeljak: currentOdjeljak || undefined,
        tekst: '',
      };
      pendingCaption = '';
      continue;
    }

    // Kraj normativnog dijela: potpisni blok (Klasa / Urbroj / potpis)
    if (inLawBody && (/klasa|potpis/i.test(p.cls) || SIGNATURE_RE.test(trimmed))) {
      if (current) {
        current.tekst = stripTrailingSignature(current.tekst);
        articles.push(current);
        current = null;
      }
      inLawBody = false;
      afterSignatureIdx = i;
      break;
    }

    const compactUpper = trimmed.replace(/\s+/g, '').toUpperCase();
    const compactDio = DIO_COMPACT_MAP[compactUpper];

    if (!inLawBody) {
      // Prije prvog članka prihvati prvi strukturni naslov (DIO, GLAVA, I. OPĆA ODREDBA) ili naslov članka 1.
      const isNextArticle = paras[i + 1]?.text.trim().match(ARTICLE_RE);
      if (compactDio || STRUCTURE_START_RE.test(trimmed)) {
        inLawBody = true;
      } else if (
        isNextArticle &&
        trimmed.length < 130 &&
        !trimmed.startsWith('(') &&
        !trimmed.endsWith('.') &&
        !/^(?:ZAKON|UREDB|PRAVILNIK|ODLUK|Na temelju)/i.test(trimmed)
      ) {
        pendingCaption = cleanStructureText(trimmed).replace(/^[»"„]+|[«"“]+$/g, '').trim();
        continue;
      } else {
        continue;
      }
    }

    // DIO ili rimska/arapska glavna sekcija (npr. "DIO PRVI", "I. OPĆA ODREDBA", "II. PLANIRANJE...")
    if (
      compactDio ||
      /^(?:DIO\s+[A-ZČĆŽŠĐa-zčćžšđ]+|PRVI\s+DIO|DRUGI\s+DIO|TREĆI\s+DIO|ČETVRTI\s+DIO|PETI\s+DIO|ŠESTI\s+DIO|SEDMI\s+DIO|OSMI\s+DIO|DEVETI\s+DIO|DESETI\s+DIO)\b/i.test(
        trimmed
      ) ||
      (/^[IVXLCDM]+\.\s+[A-ZČĆŽŠĐ\s]{3,}$/.test(trimmed) && !trimmed.includes('(')) ||
      (/^\d+\.\s+[A-ZČĆŽŠĐ\s]{4,}$/.test(trimmed) && !trimmed.includes('('))
    ) {
      const dioLabel = compactDio || cleanStructureText(trimmed);
      const nextP = paras[i + 1]?.text.trim() || '';
      if (
        nextP &&
        nextP === nextP.toUpperCase() &&
        !isSubStructureHeading(nextP) &&
        !ARTICLE_RE.test(nextP) &&
        nextP.length < 120
      ) {
        currentDio = `${dioLabel} – ${cleanStructureText(nextP)}`;
        i++;
      } else {
        currentDio = dioLabel;
      }
      currentGlava = '';
      currentPoglavlje = '';
      currentOdjeljak = '';
      continue;
    }

    // GLAVA
    if (/^GLAVA\s+[IVXLCDM\d]+\.?\b/i.test(trimmed)) {
      const nextP = paras[i + 1]?.text.trim() || '';
      if (
        nextP &&
        nextP === nextP.toUpperCase() &&
        !isSubStructureHeading(nextP) &&
        !ARTICLE_RE.test(nextP) &&
        nextP.length < 120
      ) {
        currentGlava = `${cleanStructureText(trimmed)} – ${cleanStructureText(nextP)}`;
        i++;
      } else {
        currentGlava = cleanStructureText(trimmed);
      }
      currentPoglavlje = '';
      currentOdjeljak = '';
      continue;
    }

    // POGLAVLJE
    if (/^POGLAVLJE\s+[IVXLCDM\d]+\.?\b/i.test(trimmed)) {
      const nextP = paras[i + 1]?.text.trim() || '';
      if (
        nextP &&
        nextP === nextP.toUpperCase() &&
        !isSubStructureHeading(nextP) &&
        !ARTICLE_RE.test(nextP) &&
        nextP.length < 120
      ) {
        currentPoglavlje = `${cleanStructureText(trimmed)} – ${cleanStructureText(nextP)}`;
        i++;
      } else {
        currentPoglavlje = cleanStructureText(trimmed);
      }
      currentOdjeljak = '';
      continue;
    }

    // ODJELJAK
    if (
      /^ODJELJAK\s+[A-Z\d]+\.?\b/i.test(trimmed) ||
      /^\d+\.\d+\.\s+[A-ZČĆŽŠĐ\s]{4,}$/.test(trimmed)
    ) {
      currentOdjeljak = cleanStructureText(trimmed);
      continue;
    }

    // Naslov članka (neposredno iznad "Članak N." ili kurziv podnaslov)
    const isNextArticle = paras[i + 1]?.text.trim().match(ARTICLE_RE);
    const looksLikeCaption =
      trimmed.length < 130 &&
      !trimmed.startsWith('(') &&
      !trimmed.endsWith('.') &&
      !/^(?:DIO|GLAVA|POGLAVLJE|ODJELJAK)/i.test(trimmed);

    if (isNextArticle && looksLikeCaption) {
      pendingCaption = cleanStructureText(trimmed).replace(/^[»"„]+|[«"“]+$/g, '').trim();
      continue;
    }

    if (
      (/kurz/i.test(p.cls) || p.cls.includes('podnaslov')) &&
      trimmed.length < 150 &&
      !trimmed.startsWith('(') &&
      !trimmed.startsWith('1.')
    ) {
      pendingCaption = cleanStructureText(trimmed).replace(/^[»"„]+|[«"“]+$/g, '').trim();
      continue;
    }

    if (current) {
      current.tekst = current.tekst ? `${current.tekst}\n${trimmed}` : trimmed;
    }
  }

  if (current) {
    current.tekst = stripTrailingSignature(current.tekst);
    articles.push(current);
  }

  // 3. Provjeri postoje li PRILOZI (PRILOG 1., PRILOG 2. ...) nakon potpisnog bloka
  if (afterSignatureIdx !== -1 && afterSignatureIdx + 1 < paras.length) {
    const tail = paras.slice(afterSignatureIdx + 1);
    const prilogIndices: Array<{ idx: number; label: string }> = [];

    for (let i = 0; i < tail.length; i++) {
      const t = tail[i].text.trim();
      const pm = t.match(/^PRILOG\s+(\d+|[IVXLCDM]+)\.?[:]?$/i);
      if (pm) {
        prilogIndices.push({ idx: i, label: `Prilog ${pm[1]}.` });
      }
    }

    for (let k = 0; k < prilogIndices.length; k++) {
      const start = prilogIndices[k].idx;
      const end = k + 1 < prilogIndices.length ? prilogIndices[k + 1].idx : tail.length;
      const chunkParas = tail.slice(start + 1, end).map((x) => x.text.trim()).filter(Boolean);
      if (chunkParas.length === 0) continue;

      const firstLine = chunkParas[0].replace(/\n+/g, ' ');
      const naslov = firstLine.length <= 120 ? firstLine : undefined;
      const tekst = chunkParas.join('\n').trim();

      articles.push({
        clanak_broj: prilogIndices[k].label,
        naslov,
        struktura: 'PRILOZI',
        dio: 'PRILOZI',
        tekst,
      });
    }
  }

  const finalTitle = detectedTitle || 'Novi propis';
  const tip = inferTipFromTitle(finalTitle);
  const nn = inferNnFromUrl(url);

  return {
    naziv: finalTitle,
    kratica: inferKraticaFromTitle(finalTitle, tip),
    tip,
    podrucje: inferPodrucjeFromTitle(finalTitle),
    nn,
    opis: '',
    url,
    izvorTip: 'narodne-novine',
    articles: articles.filter((a) => a.tekst.trim().length > 0),
  };
}

function extractZakonHrBlockText($: cheerio.CheerioAPI, $content: cheerio.Cheerio<any>): string {
  const lines: string[] = [];
  const children = $content.children().toArray();
  if (children.length === 0) {
    return cleanSpaces($content.text());
  }

  for (const child of children) {
    const tag = ((child as any).tagName || '').toLowerCase();
    if (tag === 'ul' || tag === 'ol') {
      $(child)
        .children('li')
        .each((idx, li) => {
          const t = cleanSpaces($(li).text());
          if (t) lines.push(tag === 'ol' ? `${idx + 1}. ${t}` : `- ${t}`);
        });
      continue;
    }
    if (tag === 'table') {
      $(child)
        .find('tr')
        .each((_, tr) => {
          const row = $(tr)
            .children('th, td')
            .map((__, td) => cleanSpaces($(td).text()))
            .get()
            .filter(Boolean)
            .join(' | ');
          if (row) lines.push(row);
        });
      continue;
    }
    const t = cleanSpaces($(child).text());
    if (t) lines.push(t);
  }

  return lines.join('\n').trim();
}

/**
 * Parser za zakon.hr stranice zakona i podzakonskih propisa
 */
export function parseZakonHrHtml(html: string, url?: string): ParsedPropisDraft {
  const $ = cheerio.load(html);

  let detectedTitle =
    cleanSpaces($('h1').first().text()) ||
    cleanSpaces($('title').text()).replace(/\s*[-–|]\s*Zakon\.hr.*$/i, '').trim();
  detectedTitle = detectedTitle.replace(/\s*\(pročišćeni tekst.*\)$/i, '').trim();

  let detectedNn = '';
  $('p, div, span').each((_, el) => {
    if (detectedNn) return;
    const t = cleanSpaces($(el).text());
    if (/^NN\s+\d+\/\d+/.test(t) && t.length < 180) {
      detectedNn = t;
    }
  });
  if (!detectedNn) detectedNn = inferNnFromUrl(url);

  const blocks = $('#pretrazitekst > .cms-block, #pretrazitekst .cms-block').toArray();
  const articles: ParsedPropisArticle[] = [];
  let currentDio = '';
  let currentGlava = '';
  let currentOdjeljak = '';

  for (const el of blocks) {
    const $b = $(el);
    const titleEl = $b.find('.cms-block-title-text, .cms-block-title-plain').first();
    const titleClass = titleEl.find('[class]').first().attr('class') || titleEl.attr('class') || '';
    const titleText = cleanSpaces(titleEl.text());
    if (!titleText) continue;

    // Zaustavi se prije zasebnih prijelaznih odredbi iz pojedinih NN novela
    if (/^Prijelazne\s+i\s+zavr[šs]ne\s+odredbe\s+iz\s+NN/i.test(titleText)) {
      break;
    }

    const artMatch = titleText.match(/^Članak\s+(\d+)\.?\s*([a-zčćžšđ]{0,3})\.?$/i);
    if (!artMatch) {
      if (titleClass.includes('cms-zakon-h3') || /^DIO\s+/i.test(titleText) || /^[IVXLCDM]+\.\s+/i.test(titleText)) {
        currentDio = titleText;
        currentGlava = '';
        currentOdjeljak = '';
      } else if (/^Glava\s+/i.test(titleText) || titleClass.includes('cms-zakon-h4')) {
        currentGlava = titleText;
        currentOdjeljak = '';
      } else if (/^Odjeljak\s+/i.test(titleText) || titleClass.includes('cms-zakon-h5')) {
        currentOdjeljak = titleText;
      }
      continue;
    }

    const clanakBroj = normalizeArticleLabel(artMatch[1], artMatch[2]);
    const naslov = cleanSpaces($b.find('.cms-block-subtitle').text()) || undefined;
    const $content = $b.find('.cms-block-content').first();
    let bodyText = '';
    if ($content.length > 0) {
      bodyText = extractZakonHrBlockText($, $content);
    } else {
      const clone = $b.clone();
      clone.find('.cms-block-title-plain, .cms-block-title-text, .cms-block-subtitle').remove();
      bodyText = cleanSpaces(clone.text());
    }

    const strukturaParts = [currentDio, currentGlava, currentOdjeljak].filter(Boolean);

    articles.push({
      clanak_broj: clanakBroj,
      tekst: bodyText || 'Brisan.',
      naslov,
      struktura: strukturaParts.length > 0 ? strukturaParts.join(' › ') : undefined,
      dio: currentDio || undefined,
      glava: currentGlava || undefined,
      odjeljak: currentOdjeljak || undefined,
    });
  }

  // Ako zakon.hr podzakonski propis nema .cms-block strukturu, probaj plain-text fallback
  if (articles.length === 0) {
    const fallbackText = $('#pretrazitekst').text() || $('main').text() || $('body').text();
    const plain = parsePlainTextPropis(fallbackText);
    return {
      ...plain,
      naziv: detectedTitle || plain.naziv,
      nn: detectedNn || plain.nn,
      url,
      izvorTip: 'zakon.hr',
    };
  }

  const finalTitle = detectedTitle || 'Novi propis';
  const tip = inferTipFromTitle(finalTitle);

  return {
    naziv: finalTitle,
    kratica: inferKraticaFromTitle(finalTitle, tip),
    tip,
    podrucje: inferPodrucjeFromTitle(finalTitle),
    nn: detectedNn,
    opis: '',
    url,
    izvorTip: 'zakon.hr',
    articles,
  };
}

/**
 * Deterministički parser za čisti tekst (PDF, DOCX, DOC, TXT ili zalijepljeni tekst)
 */
export function parsePlainTextPropis(rawText: string, fileName?: string): ParsedPropisDraft {
  const normalized = (rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/ˇ\s*C/g, 'Č')
    .replace(/ˇ\s*c/g, 'č')
    .replace(/ČLANAK/g, 'Članak')
    .replace(/CLANAK/g, 'Članak')
    .replace(/^#+\s*/gm, '');

  const lines = normalized.split('\n').map((l) => l.replace(/\u00a0/g, ' ').trim());

  // Pokušaj prepoznati naziv propisa iz prvih 25 redaka ili imena datoteke
  let detectedTitle = '';
  for (let i = 0; i < Math.min(lines.length, 25); i++) {
    const l = lines[i].replace(/\*\*/g, '').trim();
    if (!l) continue;
    if (/^(?:ZAKON|UREDBA|UREDBU|PRAVILNIK|ODLUKA|ODLUKU|POSLOVNIK)$/i.test(l)) {
      const next = (lines[i + 1] || '').replace(/\*\*/g, '').trim();
      if (next && next.length > 3 && !/^Članak/i.test(next)) {
        const head = l.replace(/UREDBU/i, 'UREDBA').replace(/ODLUKU/i, 'ODLUKA');
        detectedTitle = normalizePropisTitle(`${head} ${next}`);
        break;
      }
    }
    if (/^(?:Zakon|Uredba|Pravilnik|Odluka|Poslovnik)\s+o\s+.{4,180}$/i.test(l)) {
      detectedTitle = normalizePropisTitle(l);
      break;
    }
  }
  if (!detectedTitle && fileName) {
    detectedTitle = fileName
      .replace(/\.(pdf|docx?|txt)$/i, '')
      .replace(/[_]+/g, ' ')
      .trim();
  }

  // Pokušaj izvući NN oznaku iz zaglavlja teksta
  const headSlice = lines.slice(0, 30).join(' ');
  const nnMatches = headSlice.match(/NN\s+\d{1,3}\/\d{2}(?:\s*,\s*\d{1,3}\/\d{2})*/i);
  const nnLong = headSlice.match(/Narodne\s+novine[«"»,\s]+br(?:oj|\.)?\s*(\d{1,3}\/\d{2}(?:\s*,\s*\d{1,3}\/\d{2})*)/i);
  const detectedNn = nnMatches ? nnMatches[0].replace(/\s+/g, ' ').trim() : nnLong ? `NN ${nnLong[1]}` : '';

  const articles: ParsedPropisArticle[] = [];
  let current: ParsedPropisArticle | null = null;
  let currentDio = '';
  let currentGlava = '';
  let currentPoglavlje = '';
  let currentOdjeljak = '';
  let pendingCaption = '';
  let inLawBody = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].replace(/^\*\*|\*\*$/g, '').trim();
    if (!rawLine) continue;

    // Provjeri je li redak početak članka: "Članak 1." ili "Članak 1. (1) Tekst..."
    const artLineMatch = rawLine.match(/^Članak\s+(\d+)\.?\s*([a-zčćžšđ]{0,3})\.?(?:\s+(.*))?$/i);
    if (artLineMatch && (!artLineMatch[3] || /^\(\d+\)|^[A-ZČĆŽŠĐ„»"]/.test(artLineMatch[3]))) {
      inLawBody = true;
      if (current) {
        current.tekst = stripTrailingSignature(current.tekst);
        articles.push(current);
      }

      const breadcrumbs = [currentDio, currentGlava, currentPoglavlje, currentOdjeljak]
        .filter(Boolean)
        .join(' › ');

      current = {
        clanak_broj: normalizeArticleLabel(artLineMatch[1], artLineMatch[2]),
        naslov: pendingCaption || undefined,
        struktura: breadcrumbs || undefined,
        dio: currentDio || undefined,
        glava: currentGlava || undefined,
        poglavlje: currentPoglavlje || undefined,
        odjeljak: currentOdjeljak || undefined,
        tekst: (artLineMatch[3] || '').trim(),
      };
      pendingCaption = '';
      continue;
    }

    if (inLawBody && SIGNATURE_RE.test(rawLine)) {
      if (current) {
        current.tekst = stripTrailingSignature(current.tekst);
        articles.push(current);
        current = null;
      }
      inLawBody = false;
      continue;
    }

    const compactUpper = rawLine.replace(/\s+/g, '').toUpperCase();
    const compactDio = DIO_COMPACT_MAP[compactUpper];

    if (!inLawBody) {
      if (compactDio || STRUCTURE_START_RE.test(rawLine)) {
        inLawBody = true;
      } else {
        // Provjeri je li naslov prvog članka
        const nextNonEmpty = lines.slice(i + 1).find((x) => x.trim().length > 0) || '';
        if (
          /^Članak\s+\d+/i.test(nextNonEmpty.replace(/^\*\*|\*\*$/g, '').trim()) &&
          rawLine.length < 120 &&
          !rawLine.endsWith('.') &&
          !/^(?:Zakon|Uredb|Pravilnik|Odluk|Na temelju)/i.test(rawLine)
        ) {
          pendingCaption = rawLine;
        }
        continue;
      }
    }

    // Strukturni naslovi
    if (
      compactDio ||
      /^(?:DIO\s+[A-ZČĆŽŠĐa-zčćžšđ]+|PRVI\s+DIO|DRUGI\s+DIO|TREĆI\s+DIO|ČETVRTI\s+DIO|PETI\s+DIO)\b/i.test(rawLine) ||
      (/^[IVXLCDM]+\.\s+[A-ZČĆŽŠĐ\s]{3,}$/.test(rawLine) && !rawLine.includes('('))
    ) {
      currentDio = compactDio || rawLine;
      currentGlava = '';
      currentPoglavlje = '';
      currentOdjeljak = '';
      continue;
    }

    if (/^GLAVA\s+[IVXLCDM\d]+\.?\b/i.test(rawLine)) {
      currentGlava = rawLine;
      currentPoglavlje = '';
      currentOdjeljak = '';
      continue;
    }

    if (/^POGLAVLJE\s+[IVXLCDM\d]+\.?\b/i.test(rawLine)) {
      currentPoglavlje = rawLine;
      currentOdjeljak = '';
      continue;
    }

    if (/^ODJELJAK\s+[A-Z\d]+\.?\b/i.test(rawLine)) {
      currentOdjeljak = rawLine;
      continue;
    }

    // Naslov neposredno iznad sljedećeg članka
    const nextNonEmpty = lines.slice(i + 1).find((x) => x.trim().length > 0) || '';
    if (
      /^Članak\s+\d+/i.test(nextNonEmpty.replace(/^\*\*|\*\*$/g, '').trim()) &&
      rawLine.length < 120 &&
      !rawLine.startsWith('(') &&
      !rawLine.endsWith('.') &&
      !rawLine.endsWith(';')
    ) {
      pendingCaption = rawLine;
      continue;
    }

    if (current) {
      current.tekst = current.tekst ? `${current.tekst}\n${rawLine}` : rawLine;
    }
  }

  if (current) {
    current.tekst = stripTrailingSignature(current.tekst);
    articles.push(current);
  }

  const finalTitle = detectedTitle || 'Novi propis';
  const tip = inferTipFromTitle(finalTitle);

  return {
    naziv: finalTitle,
    kratica: inferKraticaFromTitle(finalTitle, tip),
    tip,
    podrucje: inferPodrucjeFromTitle(finalTitle),
    nn: detectedNn,
    opis: '',
    izvorTip: fileName ? 'datoteka' : 'tekst',
    articles: articles.filter((a) => a.tekst.trim().length > 0),
  };
}

/**
 * Sigurno dohvaćanje i parsiranje propisa s URL-a (narodne-novine.nn.hr ili zakon.hr)
 */
export async function fetchPropisFromUrl(rawUrl: string): Promise<ParsedPropisDraft> {
  const trimmed = rawUrl.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error('Uneseni URL nije valjan. Primjer: https://narodne-novine.nn.hr/clanci/sluzbeni/...');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Podržani su samo HTTP/HTTPS linkovi.');
  }

  const host = parsedUrl.hostname.toLowerCase();
  const isNn = host === 'narodne-novine.nn.hr';
  const isZakonHr = host === 'zakon.hr' || host === 'www.zakon.hr';

  if (!isNn && !isZakonHr) {
    throw new Error(
      'Izravni uvoz putem linka podržan je za službene izvore narodne-novine.nn.hr i zakon.hr. Za ostale izvore učitajte PDF/Word ili zalijepite tekst.'
    );
  }

  const res = await fetch(parsedUrl.toString(), {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'hr-HR,hr;q=0.9,en;q=0.8',
    },
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Portal je vratio HTTP ${res.status} (${res.statusText}) za navedeni URL.`);
  }

  const html = await res.text();
  if (isNn) {
    return parseNarodneNovineHtml(html, parsedUrl.toString());
  }
  return parseZakonHrHtml(html, parsedUrl.toString());
}

const delay = (ms: number) => new Promise((res) => setTimeout(res, ms));

async function getBatchEmbeddings768(texts: string[], retries = 3): Promise<number[][]> {
  const apiKey =
    process.env.GOOGLE_GEMINI_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  if (!apiKey) {
    throw new Error('Nedostaje Gemini API ključ u konfiguraciji poslužitelja.');
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const aiModel = genAI.getGenerativeModel({ model: 'gemini-embedding-001' });

  try {
    const res = await aiModel.batchEmbedContents({
      requests: texts.map(
        (t) =>
          ({
            content: { role: 'user', parts: [{ text: t.slice(0, 8000) }] },
            outputDimensionality: 768,
          }) as any
      ),
    });
    return res.embeddings.map((e) => e.values);
  } catch (err: any) {
    if (retries > 0 && (err.message?.includes('429') || err.message?.includes('RESOURCE_EXHAUSTED'))) {
      await delay(3000);
      return getBatchEmbeddings768(texts, retries - 1);
    }
    throw err;
  }
}

/**
 * Generira 768-dim embeddinge u serijama po 25, sprema propis u Supabase tablicu `zakoni`
 * i ažurira strukturni katalog `src/data/propisi-structure.json`.
 */
export async function embedAndSavePropisToDb(params: {
  naziv: string;
  articles: ParsedPropisArticle[];
  replaceExisting?: boolean;
}): Promise<{ savedCount: number; deletedCount: number }> {
  const db = supabaseServer || supabaseClient;
  const { naziv, articles, replaceExisting = true } = params;

  if (!naziv.trim() || articles.length === 0) {
    throw new Error('Naziv propisa i barem jedan članak su obavezni.');
  }

  let deletedCount = 0;
  if (replaceExisting) {
    const { error: delError, count } = await db
      .from('zakoni')
      .delete({ count: 'exact' })
      .eq('naziv_zakona', naziv);

    if (delError) {
      throw new Error(`Greška pri uklanjanju prethodne verzije propisa: ${delError.message}`);
    }
    deletedCount = count ?? 0;
  }

  let supportsStructureColumns = true;
  let savedCount = 0;
  const BATCH_SIZE = 25;

  for (let b = 0; b < articles.length; b += BATCH_SIZE) {
    const batch = articles.slice(b, b + BATCH_SIZE);
    const textsForEmbedding = batch.map((art) => {
      return `${naziv}, ${art.clanak_broj}${art.naslov ? ` (${art.naslov})` : ''}\n${
        art.struktura ? `[${art.struktura}]\n` : ''
      }${art.tekst}`;
    });

    const embeddings = await getBatchEmbeddings768(textsForEmbedding);

    const payloadsWithStructure = batch.map((art, idx) => {
      const row: Record<string, any> = {
        naziv_zakona: naziv,
        clanak_broj: art.clanak_broj,
        tekst: art.tekst,
        embedding: embeddings[idx],
      };
      if (art.naslov) row.naslov = art.naslov;
      if (art.struktura) row.struktura = art.struktura;
      if (art.dio) row.dio = art.dio;
      if (art.glava) row.glava = art.glava;
      if (art.poglavlje) row.poglavlje = art.poglavlje;
      if (art.odjeljak) row.odjeljak = art.odjeljak;
      return row;
    });

    const payloadsStandard = batch.map((art, idx) => ({
      naziv_zakona: naziv,
      clanak_broj: art.clanak_broj,
      tekst: art.tekst,
      embedding: embeddings[idx],
    }));

    let insError: any = null;
    if (supportsStructureColumns) {
      const res = await db.from('zakoni').insert(payloadsWithStructure);
      insError = res.error;
      if (
        insError &&
        (insError.message?.includes('column') || insError.message?.includes('does not exist'))
      ) {
        supportsStructureColumns = false;
        const fallback = await db.from('zakoni').insert(payloadsStandard);
        insError = fallback.error;
      }
    } else {
      const fallback = await db.from('zakoni').insert(payloadsStandard);
      insError = fallback.error;
    }

    if (insError) {
      throw new Error(`Greška pri upisu članaka (${b + 1}-${b + batch.length}): ${insError.message}`);
    }

    savedCount += batch.length;
    if (b + BATCH_SIZE < articles.length) {
      await delay(150);
    }
  }

  // Ažuriraj lokalni katalog strukture radi prikaza glava/dijelova u /propisi
  const structEntries: Record<string, StructureEntry> = {};
  for (const a of articles) {
    structEntries[a.clanak_broj] = {
      naslov: a.naslov || undefined,
      struktura: a.struktura || undefined,
      dio: a.dio || undefined,
      glava: a.glava || undefined,
      poglavlje: a.poglavlje || undefined,
      odjeljak: a.odjeljak || undefined,
    };
  }
  try {
    await upsertPropisStructure(naziv, structEntries);
  } catch (err: any) {
    console.warn(`Upozorenje: nije moguće ažurirati propisi-structure.json: ${err.message}`);
  }

  return { savedCount, deletedCount };
}
