import { decodeDocLabel } from '@/lib/predmet-meta';

export const APPEAL_QUOTE_PLACEHOLDER = '[[CITAT_ZALBE]]';

const NON_APPEAL_DOC_PATTERN =
  /ko[šs]ulj|dopis|kompletn|odgovor|rje[šs]enj|rjesenj|dostavnic|punomo[ćc]|punomoc/i;

/**
 * Pronalazi zaseban dokument izjavljene žalbe u spisu predmeta (isključujući dopise, košuljice i cjelovite skenove spisa).
 */
export function findDedicatedZalbaDoc<
  T extends { tip_dokumenta: string; raw_text?: string | null },
>(docs: T[]): T | undefined {
  const nonEmptyDocs = (docs || []).filter(
    (d) => typeof d.raw_text === 'string' && d.raw_text.trim().length > 0
  );

  // 1. Prolaz: eksplicitno označena vrsta dokumenta "Žalba"
  const byVrsta = nonEmptyDocs.find((d) => {
    const meta = decodeDocLabel(d.tip_dokumenta);
    const v = (meta.vrsta || '').trim().toLowerCase();
    if (!v || NON_APPEAL_DOC_PATTERN.test(v)) return false;
    return v === 'žalba' || v === 'zalba' || v.includes('žalb') || v.includes('zalb');
  });
  if (byVrsta) return byVrsta;

  // 2. Prolaz: vrsta "Ostalo" ili prazna vrsta čiji izvorni naziv datoteke ukazuje na žalbu
  return nonEmptyDocs.find((d) => {
    const meta = decodeDocLabel(d.tip_dokumenta);
    const v = (meta.vrsta || '').trim().toLowerCase();
    if (v && v !== 'ostalo') return false;
    const name = (meta.izvorniNaziv || d.tip_dokumenta || '').toLowerCase();
    if (NON_APPEAL_DOC_PATTERN.test(name) || /\b(spis|nacrt)\b/i.test(name)) {
      return false;
    }
    return name.includes('žalb') || name.includes('zalb');
  });
}

export function normalizeExtractedLegalText(raw: string): string {
  if (!raw) return '';

  // 1. Spoji riječi prekinute crticom na kraju retka (npr. "obve-\nza" -> "obveza")
  const text = raw.replace(
    /([a-zA-ZčćžšđČĆŽŠĐ]+)-\s*\r?\n\s*([a-zčćžšđ]+)/g,
    '$1$2'
  );

  const rawLines = text.split(/\r?\n/).map((l) => l.trim());

  // Provjeri ima li dokument već jasnu strukturu praznih redaka između odlomaka
  // (npr. iz vizualnog PDF parsera ili Worda). Ako ima, poštuj te stvarne granice odlomaka
  // i nemoj umjetno razbijati svaku rečenicu unutar istog odlomka u zaseban odlomak.
  const nonEmptyCount = rawLines.filter((l) => l.length > 0).length;
  const blankLineCount = rawLines.filter((l) => l.length === 0).length;
  const hasExplicitParagraphBreaks = nonEmptyCount > 8 && blankLineCount >= Math.max(2, nonEmptyCount * 0.06);

  const paragraphs: string[] = [];
  let currentWords: string[] = [];

  const isHeadingOrBreak = (line: string, prevLine?: string): boolean => {
    if (!line) return false;
    // Izbjegni lažni prekid kada redak počinje brojem iz prijeloma rečenice (npr. "članka\n2. ovoga Zakona" ili "1.\ngodine")
    const prevEndsMidCitation = Boolean(
      prevLine && /(?:članka|čl\.|stavka|st\.|točke|toč\.|članak|od|dana|broj|br\.)$/i.test(prevLine)
    );
    // Rimske točke na početku: "I.", "II.", "III."
    if (/^[IVXLCDM]{1,5}\.\s+[A-ZČĆŽŠĐ„"'(0-9]/.test(line)) return true;
    // Arapske točke / podtočke: "1.", "2.", "1)", "a)" — samo ako nije nastavak citata članka/datuma
    if (!prevEndsMidCitation && /^(?:[0-9]{1,2}[.)]|[a-zčćžšđ]\))\s+/.test(line)) {
      if (!/^[0-9]{1,2}\.\s+(?:ovoga|ovog|istoga|istog|stavk|točk|godin|zakon|uredb|pravilnik)/i.test(line)) {
        return true;
      }
    }
    // Odvjetničke oznake poglavlja: "Ad 1.)", "Ad 2.)", "Ad I."
    if (/^Ad\s+(?:[0-9]{1,2}|[IVXLCDM]{1,5})\.?\)?\s*/i.test(line)) return true;
    // Oznake akta, zaglavlja i dokaznih prijedloga
    if (
      /^(KLASA|URBROJ|REPUBLIKA|HRVATSKE|MINISTARSTVO|ŽALB[AU]\b|R\s*J\s*E\s*Š\s*E\s*N\s*J\s*E|O\s*B\s*R\s*A\s*Z\s*L\s*O\s*Ž\s*E\s*N\s*J\s*E|ODLUKA|PREDMET:|DOKAZ:|DOKAZI:|PRIJEDLOG:|ZAKLJUČAK|UPUTA O PRAVNOM LIJEKU|DOSTAVITI:)/i.test(
        line
      )
    ) {
      return true;
    }
    // Znakovi nabrajanja (crtica ili točka)
    if (/^[-–—•*]\s+/.test(line)) return true;
    return false;
  };

  const endsWithSentenceTerminal = (line: string): boolean => {
    if (!line) return false;
    if (!/[.!?]$/.test(line)) return false;
    const isAbbr =
      /\b(god|br|st|čl|dr|tzv|k\.o|zk\.ul|k\.č|z\.k|npr|itd|sl|str|ing|dipl|iur|odv|mr|sc|prof|d\.o\.o|d\.d|j\.d\.o\.o|t\.d)\.$/i.test(
        line
      );
    return !isAbbr;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];

    if (!line) {
      if (currentWords.length > 0) {
        paragraphs.push(currentWords.join(' '));
        currentWords = [];
      }
      continue;
    }

    // Ako linija izgleda kao novi naslov/poglavlje/točka, zatvori prethodni odlomak
    const prevLine = currentWords.length > 0 ? currentWords[currentWords.length - 1] : undefined;
    if (isHeadingOrBreak(line, prevLine) && currentWords.length > 0) {
      paragraphs.push(currentWords.join(' '));
      currentWords = [];
    }

    currentWords.push(line);

    // Heuristički prijelom odlomka na kraju rečenice koristi SAMO kada dokument nema
    // ugrađene prazne retke (npr. rascjepkani OCR bez razmaka između odlomaka)
    if (
      !hasExplicitParagraphBreaks &&
      endsWithSentenceTerminal(line) &&
      (currentWords.length >= 4 || line.length > 40)
    ) {
      const nextLine = rawLines[i + 1];
      if (!nextLine || isHeadingOrBreak(nextLine, line) || /^[A-ZČĆŽŠĐ0-9„"'(]/.test(nextLine)) {
        paragraphs.push(currentWords.join(' '));
        currentWords = [];
      }
    }
  }

  if (currentWords.length > 0) {
    paragraphs.push(currentWords.join(' '));
  }

  return paragraphs
    .map((p) => p.replace(/[ \t]+/g, ' ').trim())
    .filter((p) => p.length > 0)
    .join('\n\n');
}

/**
 * Čisti generirani nacrt akta od neželjenih prijeloma redaka unutar navodnika žalbe
 * ili usred rečenica koje su nastale preslikavanjem PDF/OCR formata,
 * pritom čuvajući stvarne prijelome poglavlja i odlomaka žalbe.
 */
export function cleanDraftActFormatting(draft: string): string {
  if (!draft) return '';

  let text = draft;

  // 1. Očisti navodnike žalbe „...“ SAMO ako sadrže rascjepkane linije od po nekoliko riječi
  text = text.replace(/„([^“]+)“/g, (match, inner) => {
    const lines = inner.split(/\r?\n/).filter((l: string) => l.trim().length > 0);
    const avgLen = lines.length > 0 ? inner.length / lines.length : 100;
    if (lines.length > 3 && avgLen < 42) {
      return `„${normalizeExtractedLegalText(inner)}“`;
    }
    return match;
  });

  // 2. Spoji pojedinačne prekinute riječi usred rečenice (ali NIKADA ne spajaj prazne retke \n\n ni nove točke/poglavlja)
  text = text.replace(
    /([^\n.!?:;„"»\r\n]{1,35})\r?\n(?![\r\n])(?!(?:[IVXLCDM]{1,5}\.|[0-9]{1,2}[.)]|Ad\s+|Dokaz:|[-–—•*]\s))([a-zčćžšđ])/g,
    '$1 $2'
  );

  return text;
}

const STANDALONE_PAGE_NUMBER_LINE =
  /^\s*(?:[-–—]?\s*\d{1,3}\s*[-–—]?|\d{1,3}\s*\/\s*\d{1,3}|str(?:anica)?\.?\s*\d{1,3}(?:\s*(?:od|\/)\s*\d{1,3})?|page\s*\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?)\s*$/i;

/**
 * Priprema čisti izvorni tekst žalbe za izravno programsko umetanje pod navodnike „...“.
 */
export function prepareVerbatimAppealQuote(rawText: string): string {
  if (!rawText) return '';

  const withoutPageNumbers = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !STANDALONE_PAGE_NUMBER_LINE.test(line))
    .join('\n');

  let normalized = normalizeExtractedLegalText(withoutPageNumbers).trim();

  if (
    (normalized.startsWith('„') && normalized.endsWith('“')) ||
    (normalized.startsWith('"') && normalized.endsWith('"'))
  ) {
    normalized = normalized.slice(1, -1).trim();
  }

  return normalized;
}

/**
 * Zamjenjuje marker [[CITAT_ZALBE]] (uključujući eventualne okolne navodnike) punim citatom žalbe.
 */
export function replaceAppealPlaceholderInText(
  text: string,
  appealQuote: string
): { text: string; replaced: boolean } {
  if (!text || !appealQuote) {
    return { text, replaced: false };
  }
  const pattern = /(?:[„"»][ \t]*)?\[\[CITAT_ZALBE\]\](?:[ \t]*[“"«])?/g;
  let replaced = false;
  const nextText = text.replace(pattern, () => {
    replaced = true;
    return `„${appealQuote}“`;
  });
  return { text: nextText, replaced };
}
