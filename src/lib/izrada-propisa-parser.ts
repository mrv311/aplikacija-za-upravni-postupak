import fs from 'fs';
import path from 'path';
import mammoth from 'mammoth';
import * as cheerio from 'cheerio';
import { extractVisualOrderedPdfText } from '@/lib/pdf-extractor';
import * as XLSX from 'xlsx';
// @ts-ignore
import WordExtractor from 'word-extractor';
import {
  type PropisDocRole,
  type PropisDocument,
  type ParsedExcelSheet,
  type ParsedDraftStructure,
  type LocalFolderScanEntry,
  type PrimjedbaItem,
  type PrimjedbaKategorijaTijela,
  type PrimjedbaStatus,
} from './izrada-propisa-types';
import {
  detectDocumentSeries,
  isGarbledPdfText,
  stripLeadingOrderNumber,
} from './izrada-propisa-versioning';
import { parseNormativeDraft } from './propis-article-parser';

// @ts-ignore
const ExtractorClass = WordExtractor.default || WordExtractor;
const wordExtractor = new ExtractorClass();

export const SUPPORTED_PROPIS_EXTENSIONS = new Set([
  'docx',
  'doc',
  'xlsx',
  'xls',
  'pdf',
  'txt',
]);

function cleanInlineCell(text: string): string {
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

/**
 * Pretvara HTML iz mammoth-a u čisti, čitljivi Markdown koji vjerno čuva tablice (npr. Članak 3. tarife)
 * i strukturu odlomaka/lista, bez gubitka podataka.
 */
function htmlToStructuredText(html: string): { text: string; tablesCount: number } {
  const $ = cheerio.load(html);
  const blocks: string[] = [];
  let tablesCount = 0;

  const rootChildren = $('body').children().toArray();
  for (const el of rootChildren) {
    const tag = (el as any).tagName?.toLowerCase() || '';

    if (tag === 'table') {
      tablesCount += 1;
      const rows: string[][] = [];
      $(el)
        .find('tr')
        .each((_, tr) => {
          const cells: string[] = [];
          $(tr)
            .children('th, td')
            .each((__, td) => {
              // Očuvaj prijelome odlomaka unutar ćelija s <br> kako bi struktura više primjedbi preživjela GFM tablicu
              const cellParagraphs: string[] = [];
              const ps = $(td).find('p');
              if (ps.length > 0) {
                ps.each((___, p) => {
                  const t = cleanInlineCell($(p).text());
                  if (t) cellParagraphs.push(t);
                });
              } else {
                const t = cleanInlineCell($(td).text());
                if (t) cellParagraphs.push(t);
              }
              cells.push(cellParagraphs.join(' <br> '));
            });
          if (cells.some((c) => c.length > 0)) {
            rows.push(cells);
          }
        });

      if (rows.length > 0) {
        const colCount = Math.max(...rows.map((r) => r.length));
        const normalizedRows = rows.map((r) => {
          const copy = [...r];
          while (copy.length < colCount) copy.push('');
          return copy;
        });

        const header = `| ${normalizedRows[0].join(' | ')} |`;
        const sep = `| ${normalizedRows[0].map(() => '---').join(' | ')} |`;
        const body = normalizedRows
          .slice(1)
          .map((r) => `| ${r.join(' | ')} |`)
          .join('\n');

        blocks.push(body ? `${header}\n${sep}\n${body}` : `${header}\n${sep}`);
      }
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      const items: string[] = [];
      $(el)
        .children('li')
        .each((idx, li) => {
          const t = $(li).text().replace(/\s+/g, ' ').trim();
          if (t) {
            items.push(tag === 'ol' ? `${idx + 1}. ${t}` : `- ${t}`);
          }
        });
      if (items.length > 0) blocks.push(items.join('\n'));
      continue;
    }

    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text) {
      blocks.push(text);
    }
  }

  return {
    text: blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim(),
    tablesCount,
  };
}

/**
 * Lokalno parsiranje Excel datoteka (.xlsx / .xls) u čiste Markdown tablice + pregledne listove (0 AI troška).
 */
export function parseExcelBufferLocally(buffer: Buffer): {
  rawText: string;
  sheets: ParsedExcelSheet[];
} {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheets: ParsedExcelSheet[] = [];
  const sections: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;

    const matrix = XLSX.utils.sheet_to_json<any[]>(ws, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    // Filtriraj potpuno prazne retke
    const nonEmptyRows: string[][] = [];
    for (const row of matrix) {
      if (!Array.isArray(row)) continue;
      const stringRow = row.map((cell) => {
        if (cell === null || cell === undefined) return '';
        if (typeof cell === 'number') {
          // Zadrži preciznost tarifa (npr. 0.139359 -> 0,139359 ili čisti broj)
          return Number.isInteger(cell) ? String(cell) : String(Number(cell.toFixed(6)));
        }
        return cleanInlineCell(String(cell));
      });
      if (stringRow.some((c) => c.length > 0)) {
        nonEmptyRows.push(stringRow);
      }
    }

    if (nonEmptyRows.length === 0) continue;

    // Odreži prazne završne stupce
    let maxCol = 0;
    for (const r of nonEmptyRows) {
      for (let c = r.length - 1; c >= 0; c--) {
        if (r[c].length > 0) {
          if (c + 1 > maxCol) maxCol = c + 1;
          break;
        }
      }
    }
    const cappedCol = Math.min(maxCol, 24);
    const trimmedRows = nonEmptyRows.slice(0, 250).map((r) => {
      const slice = r.slice(0, cappedCol);
      while (slice.length < cappedCol) slice.push('');
      return slice;
    });

    const headers = trimmedRows[0] || [];
    const mdLines: string[] = [];
    if (trimmedRows.length > 0) {
      mdLines.push(`| ${trimmedRows[0].join(' | ')} |`);
      mdLines.push(`| ${trimmedRows[0].map(() => '---').join(' | ')} |`);
      for (const r of trimmedRows.slice(1)) {
        mdLines.push(`| ${r.join(' | ')} |`);
      }
    }
    const markdown = mdLines.join('\n');

    sheets.push({
      name: sheetName,
      rowCount: nonEmptyRows.length,
      colCount: cappedCol,
      headers,
      previewRows: trimmedRows.slice(0, 60),
      markdown,
    });

    sections.push(`### List: ${sheetName} (${nonEmptyRows.length} redaka)\n\n${markdown}`);
  }

  return {
    rawText: sections.join('\n\n'),
    sheets,
  };
}

export interface LocalParseResult {
  rawText: string;
  needsOcr: boolean;
  htmlTablesCount: number;
  excelSheets?: ParsedExcelSheet[];
  parsedDraft?: ParsedDraftStructure;
}

/**
 * Centralni lokalni parser bez IKAKVOG AI poziva (0 tokena, 0 troška).
 * Podržava: .docx, .doc, .xlsx, .xls, .pdf, .txt
 */
export async function parsePropisBufferLocally(
  buffer: Buffer,
  fileName: string,
  role: PropisDocRole
): Promise<LocalParseResult> {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  let rawText = '';
  let htmlTablesCount = 0;
  let needsOcr = false;
  let excelSheets: ParsedExcelSheet[] | undefined;

  if (ext === 'docx') {
    try {
      const htmlRes = await mammoth.convertToHtml({ buffer });
      const converted = htmlToStructuredText(htmlRes.value || '');
      rawText = converted.text;
      htmlTablesCount = converted.tablesCount;
      if (!rawText.trim()) {
        const rawRes = await mammoth.extractRawText({ buffer });
        rawText = (rawRes.value || '').trim();
      }
    } catch {
      const doc = await wordExtractor.extract(buffer);
      rawText = (doc.getBody() || '').trim();
    }
  } else if (ext === 'doc') {
    const doc = await wordExtractor.extract(buffer);
    rawText = (doc.getBody() || '').trim();
  } else if (ext === 'xlsx' || ext === 'xls') {
    const parsed = parseExcelBufferLocally(buffer);
    rawText = parsed.rawText;
    excelSheets = parsed.sheets;
    htmlTablesCount = parsed.sheets.length;
  } else if (ext === 'pdf') {
    try {
      const pdfData = await extractVisualOrderedPdfText(buffer);
      rawText = (pdfData.text || '').replace(/\r\n/g, '\n').trim();
    } catch {
      rawText = '';
    }
    const cleanLen = rawText.replace(/\s+/g, '').length;
    if (cleanLen < 50 || isGarbledPdfText(rawText)) {
      rawText = '';
      needsOcr = true;
    }
  } else if (ext === 'txt') {
    rawText = buffer.toString('utf-8').trim();
  } else {
    throw new Error(`Nepodržana vrsta datoteke: .${ext}`);
  }

  let parsedDraft: ParsedDraftStructure | undefined;
  if (role === 'aktualni_nacrt' || role === 'prethodna_verzija') {
    const candidate = parseNormativeDraft(rawText);
    if (candidate.clanci.length > 0 || candidate.preambula.length > 0) {
      parsedDraft = candidate;
    }
  }

  return {
    rawText,
    needsOcr,
    htmlTablesCount,
    excelSheets,
    parsedDraft,
  };
}

// ============================================================================
// HEURISTIČKA AUTO-KATEGORIZACIJA I DETEKCIJA POŠILJATELJA / DATUMA
// ============================================================================

const KNOWN_SENDERS: Array<{ pattern: RegExp; label: string; category: PrimjedbaKategorijaTijela }> = [
  { pattern: /\bUZZ\b|ured\w*\s+za\s+zakonodavstv/i, label: 'Ured za zakonodavstvo Vlade RH', category: 'UZZ' },
  { pattern: /\bMFIN\b|\bMINFIN\b|\bMF\b|ministarstv\w*\s+financij/i, label: 'Ministarstvo financija', category: 'TDU' },
  { pattern: /\bMINGO\b|ministarstv\w*\s+gospodarstv/i, label: 'Ministarstvo gospodarstva', category: 'TDU' },
  { pattern: /\bMMPI\b|ministarstv\w*\s+mora|ministarstv\w*\s+promet/i, label: 'Ministarstvo mora, prometa i infrastrukture', category: 'TDU' },
  { pattern: /\bMP[ŠS]R\b|ministarstv\w*\s+poljoprivred/i, label: 'Ministarstvo poljoprivrede, šumarstva i ribarstva', category: 'TDU' },
  { pattern: /\bMPUGDI\b|\bMPGI\b|prostorn\w*\s+ure[đd]enj/i, label: 'Ministarstvo prostornoga uređenja, graditeljstva i državne imovine', category: 'TDU' },
  { pattern: /\bMVEP\b|vanjsk\w*\s+i\s+europsk/i, label: 'Ministarstvo vanjskih i europskih poslova', category: 'TDU' },
  { pattern: /\bUG\s*RH\b|udrug\w*\s+gradova/i, label: 'Udruga gradova u RH', category: 'JLS / Udruge' },
  { pattern: /\bHZO\b|hrvatsk\w*\s+zajednic\w*\s+op[ćc]in/i, label: 'Hrvatska zajednica općina', category: 'JLS / Udruge' },
  { pattern: /\bHZZ\b|\bHZŽ\b|zajednic\w*\s+[žz]upanij/i, label: 'Hrvatska zajednica županija', category: 'JLS / Udruge' },
  { pattern: /\bHGK\b|gospodarsk\w*\s+komor/i, label: 'Hrvatska gospodarska komora', category: 'Gospodarstvo / Dionici' },
  { pattern: /\bHUP\b|udrug\w*\s+poslodavac/i, label: 'Hrvatska udruga poslodavaca', category: 'Gospodarstvo / Dionici' },
  { pattern: /\bHV\b|hrvatsk\w*\s+vod/i, label: 'Hrvatske vode', category: 'TDU' },
];

export function detectSenderFromText(text: string): {
  label?: string;
  category: PrimjedbaKategorijaTijela;
} {
  for (const s of KNOWN_SENDERS) {
    if (s.pattern.test(text)) {
      return { label: s.label, category: s.category };
    }
  }
  return { category: 'Ostalo' };
}

const HR_MONTH_MAP: Record<string, string> = {
  siječnja: '01', sijecnja: '01', siječanj: '01', sijecanj: '01',
  veljače: '02', veljace: '02', veljača: '02', veljaca: '02',
  ožujka: '03', ozujka: '03', ožujak: '03', ozujak: '03',
  travnja: '04', travanj: '04',
  svibnja: '05', svibanj: '05',
  lipnja: '06', lipanj: '06',
  srpnja: '07', srpanj: '07',
  kolovoza: '08', kolovoz: '08',
  rujna: '09', rujan: '09',
  listopada: '10', listopad: '10',
  studenog: '11', studenoga: '11', studeni: '11',
  prosinca: '12', prosinac: '12',
};

const HR_MONTH_REGEX_PART =
  'siječnj?a|sijecnj?a|siječanj|sijecanj|veljač[ae]|veljac[ae]|ožujk?a|ozujk?a|ožujak|ozujak|travnj?a|travanj|svibnj?a|svibanj|lipnj?a|lipanj|srpnj?a|srpanj|kolovoz[a]?|rujn?a|rujan|listopad[a]?|studenog[a]?|studeni|prosinc?a|prosinac';

export function extractDateFromFileName(name: string): string | undefined {
  if (!name) return undefined;

  // 1. "11. studenog 2026" / "13. svibanj 2026"
  const wordDate = name.match(
    new RegExp(`(\\d{1,2})\\.\\s*(${HR_MONTH_REGEX_PART})\\s*(20\\d{2})`, 'i')
  );
  if (wordDate) {
    const d = Number(wordDate[1]);
    const m = HR_MONTH_MAP[wordDate[2].toLowerCase()] || '01';
    if (d >= 1 && d <= 31) {
      return `${wordDate[3]}-${m}-${String(d).padStart(2, '0')}`;
    }
  }

  // 2. Numerički datum s 1 ili više separatora (npr. 13.5.2026, 23_11__2026, 14_4_2026)
  const numDate = name.match(/(?<!\d)(\d{1,2})[._-]+(\d{1,2})[._-]+(20\d{2})(?!\d)/);
  if (numDate) {
    const day = Number(numDate[1]);
    const month = Number(numDate[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return `${numDate[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // 3. Zbijeni DDMMYYYY (npr. 28102026)
  const compact = name.match(/(?<!\d)(\d{2})(\d{2})(20\d{2})(?!\d)/);
  if (compact) {
    const day = Number(compact[1]);
    const month = Number(compact[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return `${compact[3]}-${compact[2]}-${compact[1]}`;
    }
  }

  // 4. Dan.mjesec bez godine + godina negdje drugdje u nazivu (npr. "SVIBANJ 2026_dino 11.5.", "UREDBA 2026_16_2_")
  // Pažnja: ne koristiti \b jer "_" u "2026_dino" je word-znak u JS regexu!
  const yearAnywhere = name.match(/(?<!\d)(202[0-9])(?!\d)/)?.[1];
  if (yearAnywhere) {
    const dmMatch = name.match(/(?<!\d)(\d{1,2})[._](\d{1,2})[._](?!\d)/);
    if (dmMatch) {
      const day = Number(dmMatch[1]);
      const month = Number(dmMatch[2]);
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        return `${yearAnywhere}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }

    // 5. Samo mjesec + godina (npr. "ožujak 2026", "studeni 2026", "svibanj 2026")
    const monthYear = name.match(
      new RegExp(`(${HR_MONTH_REGEX_PART})\\s*[_-]?\\s*(20\\d{2})`, 'i')
    );
    if (monthYear) {
      const m = HR_MONTH_MAP[monthYear[1].toLowerCase()];
      if (m) return `${monthYear[2]}-${m}-01`;
    }
  }

  return undefined;
}

/**
 * Lokalno (0 AI troška) pronalazi službeni datum akta iz zaglavlja / prvih 2.800 znakova teksta dokumenta
 * (npr. "Zagreb, 08. svibnja 2026.", "Datum i mjesto održavanja: 20. studenoga 2025.", "PRIJEDLOG OD 13. SIJEČNJA 2026.").
 */
export function extractDateFromDocumentText(rawText: string): string | undefined {
  if (!rawText || isGarbledPdfText(rawText)) return undefined;
  const head = rawText
    .slice(0, 2800)
    .replace(/\bTagreb\b/gi, 'Zagreb')
    .replace(/studen\s*o\s*ga?/gi, 'studenoga')
    .replace(/siječn\s*ja/gi, 'siječnja')
    .replace(/listopa\s*da/gi, 'listopada')
    .replace(/prosinc\s*a/gi, 'prosinca')
    .replace(
      /(Zagreb|Split|Rijeka|Osijek|U\s+Zagrebu)\s*[:,]?\s*[ILl]\s*(\d)\./gi,
      '$1, 1$2.'
    );

  // Prioritet 1: Zaglavlje s gradom ili oznakom "Datum" / "PRIJEDLOG OD" (mjesec riječima)
  const priorityWord = head.match(
    new RegExp(
      `(?:Zagreb|U\\s+Zagrebu|Split|Rijeka|Osijek|Datum(?:\\s+i\\s+mjesto)?\\s+odr[žz]avanja|PRIJEDLOG\\s+OD|dana)\\s*[:,]?\\s*(\\d{1,2})\\.\\s*(${HR_MONTH_REGEX_PART})\\s*(20\\d{2})`,
      'i'
    )
  );
  if (priorityWord) {
    const d = Number(priorityWord[1]);
    const m = HR_MONTH_MAP[priorityWord[2].toLowerCase()];
    if (m && d >= 1 && d <= 31) {
      return `${priorityWord[3]}-${m}-${String(d).padStart(2, '0')}`;
    }
  }

  // Prioritet 2: Numerički datum DD.MM.YYYY. izravno uz grad/Datum u zaglavlju (prije "Veza:" linije!)
  const numHeader = head.slice(0, 1400).match(
    /(?:Zagreb|U\s+Zagrebu|Split|Rijeka|Osijek|Datum)\s*[:,]?\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(202[4-9])\.?/i
  );
  if (numHeader) {
    const d = Number(numHeader[1]);
    const m = Number(numHeader[2]);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      return `${numHeader[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Prioritet 3: Prvi puni datum s mjesecom riječima u prvih 1.500 znakova (npr. "6. svibnja 2026.")
  const anyWord = head.slice(0, 1500).match(
    new RegExp(`(\\d{1,2})\\.\\s*(${HR_MONTH_REGEX_PART})\\s*(202[4-9])`, 'i')
  );
  if (anyWord) {
    const d = Number(anyWord[1]);
    const m = HR_MONTH_MAP[anyWord[2].toLowerCase()];
    if (m && d >= 1 && d <= 31) {
      return `${anyWord[3]}-${m}-${String(d).padStart(2, '0')}`;
    }
  }

  // Prioritet 4: Numerički datum iza "od" (npr. "vrijedi od 01.07.2024.")
  const numOd = head.slice(0, 1200).match(
    /\bod\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(202[4-9])\.?/i
  );
  if (numOd) {
    const d = Number(numOd[1]);
    const m = Number(numOd[2]);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      return `${numOd[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return undefined;
}

export function classifyPropisFile(
  fileName: string,
  relativePath = ''
): {
  role: PropisDocRole;
  sender?: string;
  date?: string;
  recommended: boolean;
} {
  const lower = fileName.toLowerCase();
  const relLower = relativePath.toLowerCase();
  const ext = (lower.split('.').pop() || '').toLowerCase();
  const date = extractDateFromFileName(fileName);
  const senderInfo = detectSenderFromText(fileName);

  // 1. Excel tarife
  if (ext === 'xlsx' || ext === 'xls') {
    const isCoreTariff =
      /tarif|visina naknade|prijedlog_nuv/i.test(lower) && !/6\.2\.2026/i.test(relLower);
    return {
      role: 'excel_tarife',
      date,
      recommended: isCoreTariff,
    };
  }

  // 2. Zapisnici
  if (/zapisnik/i.test(lower) || /zapisnici/i.test(relLower)) {
    const isDocxOrNamed = ext === 'docx' || /zapisnik/i.test(lower);
    return {
      role: 'zapisnik',
      date,
      recommended: isDocxOrNamed,
    };
  }

  // 3. Mišljenja TDU / UZZ / dionika — provjeri PRIJE popratnih akata kako "Sken dopisa UZZ mišljenje.pdf" ne bi upao pod "dopis"!
  if (
    (/mi[šs]ljenj|mi_ljenj|o[čc]itovanj/i.test(lower) ||
      (/primjedbe tijela/i.test(relLower) && !/tablica/i.test(lower))) &&
    !/tablica\s+sa\s+zaprimljenim|sva\s+(?:dostavljena\s+)?mi[šs]ljenja|zaprimljena\s+sva\s+mi[šs]ljenja|tekst\s+np\b/i.test(
      lower
    )
  ) {
    const isInCabinet = /za kabinet ministrice/i.test(relLower);
    const isStudeni = /studeni 2026/i.test(relLower) && ext !== 'doc';
    const isStudeniDoc = /studeni 2026/i.test(relLower) && ext === 'pdf';
    const isFinalFolder = /uredba finalno/i.test(relLower);
    return {
      role: 'misljenje',
      sender: senderInfo.label,
      date,
      recommended: isFinalFolder || isInCabinet || isStudeniDoc || (isStudeni && ext === 'docx'),
    };
  }

  // 4. Popratni akti (Tablice primjedbi, FactSheet, Podloge, Obrazloženja, Obrazac PP, PFU, Dopisi, Zaključci)
  if (
    /tablica\s+sa\s+zaprimljenim|factsheet|podloga|obrazlo[žz]enje|obrazac\s*pp|pfu\s+obrazac|tablica\s+promjena|dopis|zaklju[čc]ak|uvodno\s+ek|prikaz\s+realnog|odgovori\s+na\s+primjedbe|odgovor\s+ministarstvu/i.test(
      lower
    )
  ) {
    const isRecommendedSupport =
      /uredba finalno/i.test(relLower) ||
      (/za kabinet ministrice/i.test(relLower) &&
        /2\.\s*podloga|3\.\s*tablica|4\.\s*factsheet|6\.\s*obrazac/i.test(lower)) ||
      (/studeni 2026/i.test(relLower) && /5\.\s*zaklju|tablica sa zaprimljenim/i.test(lower)) ||
      /tablica sa zaprimljenim.*(?:23_11__2026|27_11__2026)/i.test(lower);

    return {
      role: 'popratni_akt',
      date,
      recommended: isRecommendedSupport,
    };
  }

  // 5. Nacrti teksta propisa — bez zakucanih datuma; reconciler automatski postavlja najnoviji nacrt kao aktualni_nacrt
  if (
    (/tekst\s+np\b|nacrt\s+prijedloga\s+(?:uredbe|pravilnika|zakona|odluke)|kona[čc]ni\s+prijedlog\s+(?:uredbe|pravilnika|zakona|odluke)|nakon\s+primjedbi\s+tdu.*np\b|uredba\s+nuv/i.test(
      lower
    ) &&
      !/prezentacija/i.test(lower))
  ) {
    const isFullDraft =
      /tekst\s+np\b|nacrt\s+prijedloga|kona[čc]ni\s+prijedlog/i.test(lower) && ext === 'docx';
    const isRecommendedDraft =
      /uredba finalno|studeni 2026|za kabinet ministrice/i.test(relLower) ||
      /(?:^|[\s._-])final(?:no)?(?=$|[\s._\d-])|3_2_2026.*za 3\. sjednicu/i.test(lower);

    return {
      role: isFullDraft ? 'aktualni_nacrt' : 'prethodna_verzija',
      date,
      recommended: isRecommendedDraft,
    };
  }

  return {
    role: 'popratni_akt',
    sender: senderInfo.label,
    date,
    recommended: false,
  };
}

/**
 * Rekurzivno skenira lokalnu mapu (npr. OneDrive referentnu mapu projekta) bez ikakvog AI poziva.
 */
export function scanLocalPropisFolder(
  folderPath: string,
  alreadyImportedPaths: Set<string>,
  existingDocs: PropisDocument[] = []
): LocalFolderScanEntry[] {
  if (!folderPath || !fs.existsSync(folderPath)) {
    return [];
  }

  const results: LocalFolderScanEntry[] = [];

  const findExistingMatch = (
    fullPath: string,
    fileName: string,
    ext: string,
    sizeBytes: number,
    suggestedSender?: string
  ): PropisDocument | undefined => {
    const byPath = existingDocs.find(
      (d) => d.lokalnaPutanja && d.lokalnaPutanja.toLowerCase() === fullPath.toLowerCase()
    );
    if (byPath) return byPath;

    const cleanFile = stripLeadingOrderNumber(fileName);
    if (sizeBytes > 4096) {
      const bySize = existingDocs.find(
        (d) =>
          d.velicinaBajta === sizeBytes &&
          d.ekstenzija.toLowerCase() === ext &&
          (stripLeadingOrderNumber(d.naziv) === cleanFile ||
            stripLeadingOrderNumber(d.naziv).includes(cleanFile) ||
            cleanFile.includes(stripLeadingOrderNumber(d.naziv)) ||
            Boolean(suggestedSender && d.posiljatelj === suggestedSender))
      );
      if (bySize) return bySize;
    }

    if (cleanFile.length >= 6) {
      const byName = existingDocs.find(
        (d) =>
          d.ekstenzija.toLowerCase() === ext &&
          stripLeadingOrderNumber(d.naziv) === cleanFile &&
          Math.abs(d.velicinaBajta - sizeBytes) < 1500
      );
      if (byName) return byName;
    }
    return undefined;
  };

  const walk = (dir: string) => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('~$') || entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      const ext = (entry.name.split('.').pop() || '').toLowerCase();
      if (!SUPPORTED_PROPIS_EXTENSIONS.has(ext)) continue;

      let stat: fs.Stats | null = null;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }

      const relativePath = path.relative(folderPath, fullPath);
      const folderName = path.dirname(relativePath) === '.' ? '(glavna mapa)' : path.dirname(relativePath);
      const cls = classifyPropisFile(entry.name, relativePath);
      const matched = findExistingMatch(fullPath, entry.name, ext, stat.size, cls.sender);
      const isImported = alreadyImportedPaths.has(fullPath.toLowerCase()) || Boolean(matched);
      const seriesInfo = detectDocumentSeries({
        id: 'scan',
        naziv: entry.name,
        prikazniNaziv: entry.name,
        uloga: cls.role,
        posiljatelj: cls.sender,
        rawText: '',
        ekstenzija: ext,
      });

      results.push({
        relativePath,
        fullPath,
        fileName: entry.name,
        folderName,
        ext,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        suggestedRole: cls.role,
        suggestedSender: cls.sender,
        suggestedDate: cls.date,
        suggestedSeriesLabel: seriesInfo.serijaNaziv,
        recommended: cls.recommended,
        alreadyImported: isImported,
        matchedDocName: matched?.prikazniNaziv,
      });
    }
  };

  walk(folderPath);

  // Sortiraj: preporučeno prvo, zatim po ulozi pa po datumu izmjene (novije prvo)
  const roleOrder: Record<PropisDocRole, number> = {
    aktualni_nacrt: 0,
    prethodna_verzija: 1,
    misljenje: 2,
    excel_tarife: 3,
    zapisnik: 4,
    popratni_akt: 5,
  };

  return results.sort((a, b) => {
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    if (roleOrder[a.suggestedRole] !== roleOrder[b.suggestedRole]) {
      return roleOrder[a.suggestedRole] - roleOrder[b.suggestedRole];
    }
    return b.modifiedAt.localeCompare(a.modifiedAt);
  });
}

// ============================================================================
// LOKALNI UVOZ POSTOJEĆE WORD TABLICE PRIMJEDBI (0 AI TROŠKA)
// ============================================================================

function inferArticleFromCommentText(text: string): string {
  const regex =
    /(?:članak|članka|članku|člankom|čl\.)\s*(\d+(?:\.?[a-z])?)(?=\.|\s|,|;|$)\.?(\s*(?:stavak|stavka|stavku|stavkom|stavke|st\.)\s*(\d+\.?(?:\s*i\s*\d+\.?)?))?/gi;

  const matches: Array<{ art: string; st?: string; score: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const art = m[1].replace(/\.$/, '');
    const st = m[3]?.replace(/\s+/g, ' ').replace(/\.$/, '').trim();
    const after = text.slice(m.index, m.index + m[0].length + 55).toLowerCase();
    // Daj prednost članku koji se odnosi na Prijedlog uredbe/pravilnika/nacrt umjesto matičnog zakona
    let score = 1;
    if (/prijedlog|nacrt|uredb|pravilnik|ovog\s+akta/.test(after)) score += 3;
    if (/zakon\w*\s+o\s+/.test(after)) score -= 2;
    matches.push({ art, st, score });
  }

  if (matches.length === 0) return 'Opće primjedbe';
  matches.sort((a, b) => b.score - a.score);
  const best = matches[0];
  return best.st ? `Članak ${best.art}. st. ${best.st}.` : `Članak ${best.art}.`;
}

export type ParsedImportedPrimjedba = Omit<PrimjedbaItem, 'id' | 'createdAt' | 'updatedAt'> & {
  rawStatusColumn?: string;
};

function normalizePrimjedbaStatus(raw: string, commentText = ''): PrimjedbaStatus {
  const lower = (raw || '').toLowerCase().trim();
  if (!lower) {
    const cleanComment = (commentText || '').trim();
    if (
      /^\s*(?:nema\s+primjedb|bez\s+primjedb|suglasn[iao]\b|daje\s+se\s+suglasnost|nemamo\s+primjedb)/i.test(
        cleanComment
      ) ||
      (cleanComment.length < 200 &&
        /(?:nema\s+primjedb|bez\s+primjedb|suglasn[iao]\s+s\s+nacrtom)/i.test(cleanComment) &&
        !/predla[žz]emo|uz\s+članak|primjedba\s+na/i.test(cleanComment))
    ) {
      return 'Prima se na znanje';
    }
    return 'Na razmatranju';
  }
  if (/djelomi[čc]no/.test(lower)) return 'Djelomično se prihvaća';
  if (/ne\s+prihva[ćc]a|odbija/.test(lower)) return 'Ne prihvaća se';
  if (/prima\s+se\s+na\s+znanje|primljeno\s+na\s+znanje|bez\s+primjed/.test(lower)) {
    return 'Prima se na znanje';
  }
  if (/prihva[ćc]a|usvaja/.test(lower)) return 'Prihvaća se';
  return 'Na razmatranju';
}

/**
 * Iz sirovog stupca "Prihvaćenost primjedbi" izdvaja sve pojedinačne statuse u točnom redoslijedu
 * (npr. "Ne prihvaća se Primljeno na znanje Prihvaća se ..." -> niz od 8 statusa).
 */
export function extractStatusListFromRaw(raw: string): PrimjedbaStatus[] {
  if (!raw || !raw.trim()) return [];
  const regex =
    /(djelomi[čc]no\s+(?:se\s+)?prihva[ćc]a|ne\s+prihva[ćc]a(?:\s+se)?|prihva[ćc]a(?:\s+se)?|primljeno\s+na\s+znanje|prima\s+se\s+na\s+znanje|odbija\s+se|usvaja\s+se)/gi;
  const statuses: PrimjedbaStatus[] = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(raw)) !== null) {
    statuses.push(normalizePrimjedbaStatus(m[1]));
  }
  return statuses;
}

/**
 * Provjerava sadrži li jedan unos više spojenih primjedbi / odgovora iz jedne ćelije Word tablice.
 */
export function looksLikeCombinedPrimjedba(
  tekstPrimjedbe: string,
  obrazlozenje = '',
  rawStatusColumn = ''
): boolean {
  if (extractStatusListFromRaw(rawStatusColumn).length >= 2) {
    return true;
  }
  const text = tekstPrimjedbe || '';
  const uzClanakMatches = text.match(/uz\s+član(?:ak|ke)\s+\d+/gi) || [];
  if (uzClanakMatches.length >= 2) return true;

  if (text.length > 520) {
    const artNums = new Set<string>();
    const artRegex = /(?:članak|članka|članku|člankom|članke|čl\.)\s*(\d+)/gi;
    let m: RegExpExecArray | null;
    while ((m = artRegex.exec(text)) !== null) {
      artNums.add(m[1]);
    }
    if (artNums.size >= 2) return true;
    if (text.length > 1000 && (obrazlozenje || '').length > 450) return true;
  }
  return false;
}

/**
 * Pronalazi izvorni stupac "Prihvaćenost primjedbi" (Col 3) za određeno tijelo unutar spremljene Markdown tablice dokumenta,
 * kako bi AI razvrstavanje moglo upariti TOČNE izvorne statuse čak i za već uvezene spojene retke.
 */
export function extractRawStatusCellFromTableMarkdown(
  rawText: string,
  tijelo: string,
  tekstPrimjedbeSnippet?: string
): string {
  if (!rawText || !tijelo) return '';
  const targetBody = tijelo.toLowerCase().replace(/\s+/g, ' ').trim();
  const snippet = (tekstPrimjedbeSnippet || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

  const lines = rawText.split(/\r?\n/);
  let fallbackMatch = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue;
    const cells = trimmed
      .slice(1, -1)
      .split(/(?<!\\)\|/)
      .map((c) => c.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n').trim());
    if (cells.length < 3) continue;

    const col0 = cells[0].toLowerCase().replace(/\s+/g, ' ').trim();
    const col1 = (cells[1] || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const col2 = (cells[2] || '').trim();
    if (!col2) continue;

    if (col0 === targetBody || (col0 && (col0.includes(targetBody) || targetBody.includes(col0)))) {
      if (snippet && col1.includes(snippet)) {
        return col2;
      }
      if (!fallbackMatch || col2.length > fallbackMatch.length) {
        fallbackMatch = col2;
      }
    }
  }
  return fallbackMatch;
}

/**
 * Lokalno parsira Word tablicu primjedbi (4 stupca: TDU/Dionici | Primjedbe | Prihvaćenost | Obrazloženje)
 * iz .docx datoteke ili iz već parsiranog Markdown teksta dokumenta (0 AI troška).
 */
export async function parseExistingPrimjedbeFromDocxBuffer(
  buffer: Buffer,
  sourceDocId: string,
  sourceDocName: string,
  options?: { skipEmptyRows?: boolean }
): Promise<{ items: ParsedImportedPrimjedba[]; skippedEmptyCount: number }> {
  const skipEmptyRows = options?.skipEmptyRows ?? true;
  const htmlRes = await mammoth.convertToHtml({ buffer });
  const $ = cheerio.load(htmlRes.value || '');
  const items: ParsedImportedPrimjedba[] = [];
  let skippedEmptyCount = 0;

  $('table').each((_, table) => {
    let lastTijelo = '';
    $(table)
      .find('tr')
      .each((rowIdx, tr) => {
        const tds = $(tr).children('td, th').toArray();
        if (tds.length < 2) return;

        const getCellParagraphs = (td: any): string[] => {
          const ps: string[] = [];
          const pEls = $(td).find('p');
          if (pEls.length > 0) {
            pEls.each((__, p) => {
              const t = $(p).text().replace(/\s+/g, ' ').trim();
              if (t) ps.push(t);
            });
          } else {
            const t = $(td).text().replace(/\s+/g, ' ').trim();
            if (t) ps.push(t);
          }
          return ps;
        };

        const col0 = getCellParagraphs(tds[0]).join(' ');
        const col1Paras = getCellParagraphs(tds[1]);
        const col2Paras = tds[2] ? getCellParagraphs(tds[2]) : [];
        const col3Paras = tds[3] ? getCellParagraphs(tds[3]) : [];

        // Preskoči zaglavlje tablice
        if (
          rowIdx === 0 &&
          /tdu|dionici|tijelo|predlagatelj/i.test(col0) &&
          /primjedb|mi[šs]ljenj/i.test(col1Paras.join(' '))
        ) {
          return;
        }

        const tijelo = col0 || lastTijelo;
        if (!tijelo && col1Paras.length === 0) return;
        if (col0) lastTijelo = col0;

        const senderInfo = detectSenderFromText(tijelo);

        // Ako ćelija sadrži više zasebnih primjedbi i jednak broj statusa (kao UZZ redak u stvarnoj tablici!),
        // razdvoji ih u pojedinačne strukturirane stavke po člancima!
        if (
          col1Paras.length > 1 &&
          col2Paras.length === col1Paras.length &&
          (col3Paras.length === 0 || col3Paras.length === col1Paras.length)
        ) {
          for (let i = 0; i < col1Paras.length; i++) {
            const primjedbaTxt = col1Paras[i];
            const statusTxt = col2Paras[i] || '';
            const obrTxt = col3Paras[i] || '';
            items.push({
              tijelo,
              kategorijaTijela: senderInfo.category,
              clanakOznaka: inferArticleFromCommentText(primjedbaTxt),
              tekstPrimjedbe: primjedbaTxt,
              status: normalizePrimjedbaStatus(statusTxt, primjedbaTxt),
              obrazlozenje: obrTxt,
              izvorniDokumentId: sourceDocId,
              izvorniDokumentNaziv: sourceDocName,
              izvorUnosa: 'lokalni_docx_uvoz',
              rawStatusColumn: statusTxt,
            });
          }
        } else {
          const fullPrimjedba = col1Paras.join('\n\n').trim();
          const fullStatus = col2Paras.join('\n').trim();
          const fullObr = col3Paras.join('\n\n').trim();
          if (!fullPrimjedba && !fullObr && !fullStatus) {
            if (skipEmptyRows) {
              skippedEmptyCount++;
              return;
            }
          }

          items.push({
            tijelo,
            kategorijaTijela: senderInfo.category,
            clanakOznaka: inferArticleFromCommentText(fullPrimjedba),
            tekstPrimjedbe: fullPrimjedba || '(Mišljenje još nije zaprimljeno)',
            status: normalizePrimjedbaStatus(fullStatus, fullPrimjedba),
            obrazlozenje: fullObr,
            izvorniDokumentId: sourceDocId,
            izvorniDokumentNaziv: sourceDocName,
            izvorUnosa: 'lokalni_docx_uvoz',
            rawStatusColumn: fullStatus,
          });
        }
      });
  });

  return { items, skippedEmptyCount };
}

/**
 * Fallback: parsiranje Markdown tablice primjedbi iz spremljenog `rawText` ako izvorni .docx buffer nije na disku.
 */
export function parseExistingPrimjedbeFromMarkdown(
  rawText: string,
  sourceDocId: string,
  sourceDocName: string,
  options?: { skipEmptyRows?: boolean }
): { items: ParsedImportedPrimjedba[]; skippedEmptyCount: number } {
  const skipEmptyRows = options?.skipEmptyRows ?? true;
  const lines = (rawText || '').split(/\r?\n/);
  const items: ParsedImportedPrimjedba[] = [];
  let skippedEmptyCount = 0;
  let lastTijelo = '';

  const splitBr = (cell: string): string[] =>
    (cell || '')
      .split(/<br\s*\/?>/i)
      .map((s) => s.trim())
      .filter(Boolean);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue;
    const cells = trimmed
      .slice(1, -1)
      .split(/(?<!\\)\|/)
      .map((c) => c.replace(/\\\|/g, '|').trim());

    if (cells.length < 2) continue;
    if (cells.every((c) => /^[-:\s]+$/.test(c))) continue;
    if (/tdu|dionici|tijelo|predlagatelj/i.test(cells[0]) && /primjedb|mi[šs]ljenj/i.test(cells[1])) {
      continue;
    }

    const col0 = splitBr(cells[0]).join(' ');
    const col1Paras = splitBr(cells[1] || '');
    const col2Paras = splitBr(cells[2] || '');
    const col3Paras = splitBr(cells[3] || '');

    const tijelo = col0 || lastTijelo;
    if (col0) lastTijelo = col0;

    if (!tijelo && col1Paras.length === 0) continue;

    const fullPrimjedba = col1Paras.join('\n\n').trim();
    const fullStatus = col2Paras.join('\n').trim();
    const fullObr = col3Paras.join('\n\n').trim();

    if (!fullPrimjedba && !fullObr && !fullStatus) {
      if (skipEmptyRows) {
        skippedEmptyCount++;
        continue;
      }
    }

    const senderInfo = detectSenderFromText(tijelo);

    if (
      col1Paras.length > 1 &&
      col2Paras.length === col1Paras.length &&
      (col3Paras.length === 0 || col3Paras.length === col1Paras.length)
    ) {
      for (let i = 0; i < col1Paras.length; i++) {
        const primjedbaTxt = col1Paras[i];
        const statusTxt = col2Paras[i] || '';
        const obrTxt = col3Paras[i] || '';
        items.push({
          tijelo: tijelo || 'Nepoznato tijelo',
          kategorijaTijela: senderInfo.category,
          clanakOznaka: inferArticleFromCommentText(primjedbaTxt),
          tekstPrimjedbe: primjedbaTxt,
          status: normalizePrimjedbaStatus(statusTxt, primjedbaTxt),
          obrazlozenje: obrTxt,
          izvorniDokumentId: sourceDocId,
          izvorniDokumentNaziv: sourceDocName,
          izvorUnosa: 'lokalni_docx_uvoz',
          rawStatusColumn: statusTxt,
        });
      }
    } else {
      items.push({
        tijelo: tijelo || 'Nepoznato tijelo',
        kategorijaTijela: senderInfo.category,
        clanakOznaka: inferArticleFromCommentText(fullPrimjedba),
        tekstPrimjedbe: fullPrimjedba || '(Mišljenje još nije zaprimljeno)',
        status: normalizePrimjedbaStatus(fullStatus, fullPrimjedba),
        obrazlozenje: fullObr,
        izvorniDokumentId: sourceDocId,
        izvorniDokumentNaziv: sourceDocName,
        izvorUnosa: 'lokalni_docx_uvoz',
        rawStatusColumn: fullStatus,
      });
    }
  }

  return { items, skippedEmptyCount };
}
