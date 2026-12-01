import pdfParse from 'pdf-parse';

interface RawPdfTextItem {
  str: string;
  x: number;
  y: number;
  h: number;
  w: number;
  isVertical: boolean;
}

/**
 * Normalizira tekst stranice u alfanumerički otisak radi prepoznavanja
 * uzastopno dvostruko skeniranih identičnih stranica u spisu.
 */
function pageFingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9čćžšđ]+/g, '')
    .trim();
}

function isNearDuplicatePage(prevText: string, currText: string): boolean {
  const a = pageFingerprint(prevText);
  const b = pageFingerprint(currText);
  if (a.length < 250 || b.length < 250) return false;
  const lenRatio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  if (lenRatio < 0.8) return false;

  // Usporedi 20-znakovne blokove (shingles) — tolerira sitne OCR razlike između dvostruko skeniranih stranica
  const shingleSize = 20;
  const setA = new Set<string>();
  for (let i = 0; i <= a.length - shingleSize; i += 10) {
    setA.add(a.slice(i, i + shingleSize));
  }
  if (setA.size === 0) return false;

  let hits = 0;
  let total = 0;
  for (let i = 0; i <= b.length - shingleSize; i += 10) {
    total++;
    if (setA.has(b.slice(i, i + shingleSize))) hits++;
  }
  return total > 0 && hits / total >= 0.75;
}

/**
 * Renderira jednu PDF stranicu u TOČNOM VIZUALNOM REDOSLIJEDU ČITANJA (odozgo prema dolje,
 * s lijeva na desno: Y silazno, X uzlazno).
 *
 * Zašto je ovo ključno:
 * Standardni `pdf-parse` čita tekstualne blokove po internom redoslijedu u PDF streamu,
 * što kod skeniranih PDF-ova s ugrađenim OCR slojem iz pisarnice / skenera (ABBYY, Xerox, Canon)
 * često izmiješa odlomke i poglavlja (npr. točke 8 → 2 → 6 → 3 → 5 → 1 → 7 → 4 ili Ad 2. prije Ad 1.).
 * Sortiranjem po vizualnim (x, y) koordinatama svaka stranica, poglavlje i odlomak
 * uvijek izlaze točno onako kako stoje na papiru.
 */
async function renderVisualOrderedPage(pageData: any): Promise<string> {
  const textContent = await pageData.getTextContent({
    normalizeWhitespace: false,
    disableCombineTextItems: false,
  });

  const rawItems: RawPdfTextItem[] = (textContent.items as any[])
    .filter((it) => typeof it?.str === 'string' && it.str.length > 0)
    .map((it) => {
      const t = Array.isArray(it.transform) ? it.transform : [1, 0, 0, 1, 0, 0];
      const fontH = Math.hypot(t[2], t[3]) || Math.abs(it.height) || 10;
      return {
        str: it.str as string,
        x: Number(t[4]) || 0,
        y: Number(t[5]) || 0,
        h: fontH,
        w: typeof it.width === 'number' ? Math.abs(it.width) : 0,
        // Preskoči okomito zarotirane bočne bar-kodove/rubne oznake (rotacija ~90°)
        isVertical: Math.abs(Number(t[1]) || 0) > Math.abs(Number(t[0]) || 0) * 1.5,
      };
    })
    .filter((it) => it.str.trim().length > 0 && !it.isVertical);

  if (rawItems.length === 0) return '';

  // Sortiraj odozgo prema dolje (veći Y je bliže vrhu stranice u PDF koordinatama), zatim s lijeva na desno
  rawItems.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: Array<{ y: number; h: number; items: RawPdfTextItem[] }> = [];
  for (const it of rawItems) {
    const tol = Math.max(3.5, Math.min(8, it.h * 0.48));
    let target: (typeof lines)[number] | undefined;
    let bestDiff = Infinity;
    for (const l of lines) {
      const diff = Math.abs(l.y - it.y);
      if (diff <= tol && diff < bestDiff) {
        bestDiff = diff;
        target = l;
      }
    }
    if (target) {
      target.items.push(it);
      target.y = (target.y * (target.items.length - 1) + it.y) / target.items.length;
    } else {
      lines.push({ y: it.y, h: it.h, items: [it] });
    }
  }

  lines.sort((a, b) => b.y - a.y);

  // Izračunaj medijan razmaka između susjednih redaka na stranici za precizno prepoznavanje odlomaka
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i - 1].y - lines[i].y;
    if (g > 4 && g < 40) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 13;
  const paraThreshold = Math.max(medianGap * 1.42, 16);

  const outLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    line.items.sort((a, b) => a.x - b.x);

    let lineStr = '';
    let prevRight = -1;
    for (const it of line.items) {
      const s = it.str;
      if (!lineStr) {
        lineStr = s;
      } else {
        const gapX = it.x - prevRight;
        const needsSpace =
          !lineStr.endsWith(' ') &&
          !s.startsWith(' ') &&
          (gapX > Math.max(1.2, it.h * 0.14) || gapX < -2);
        lineStr += (needsSpace ? ' ' : '') + s;
      }
      prevRight = Math.max(prevRight, it.x + it.w);
    }

    const cleanedLine = lineStr.replace(/[ \t]+/g, ' ').trim();
    if (!cleanedLine) continue;

    if (i > 0 && outLines.length > 0) {
      const gapY = lines[i - 1].y - line.y;
      if (gapY > paraThreshold) {
        outLines.push('');
      }
    }
    outLines.push(cleanedLine);
  }

  return outLines.join('\n');
}

/**
 * Ekstrahira tekst iz PDF buffera u točnom vizualnom redoslijedu stranica, poglavlja i odlomaka
 * te uklanja uzastopno dvostruko skenirane identične stranice.
 */
export async function extractVisualOrderedPdfText(buffer: Buffer): Promise<{
  text: string;
  numpages: number;
  skippedDuplicatePages: number;
}> {
  const renderedPages: string[] = [];

  try {
    const pdfData = await pdfParse(buffer, {
      pagerender: async (pageData: any) => {
        const pageText = await renderVisualOrderedPage(pageData);
        renderedPages.push(pageText);
        return pageText;
      },
    });

    const keptPages: string[] = [];
    let skippedDuplicatePages = 0;
    for (const pageText of renderedPages) {
      const trimmed = (pageText || '').trim();
      if (!trimmed) continue;
      if (keptPages.length > 0 && isNearDuplicatePage(keptPages[keptPages.length - 1], trimmed)) {
        skippedDuplicatePages++;
        continue;
      }
      keptPages.push(trimmed);
    }

    const joined = keptPages.join('\n\n');
    if (joined.trim().length > 0) {
      return {
        text: joined,
        numpages: pdfData.numpages || renderedPages.length,
        skippedDuplicatePages,
      };
    }

    // Fallback ako custom pagerender nije vratio ništa
    return {
      text: (pdfData.text || '').trim(),
      numpages: pdfData.numpages || 0,
      skippedDuplicatePages: 0,
    };
  } catch (visualErr) {
    console.warn('extractVisualOrderedPdfText fallback na standardni pdf-parse:', visualErr);
    const fallback = await pdfParse(buffer);
    return {
      text: (fallback.text || '').trim(),
      numpages: fallback.numpages || 0,
      skippedDuplicatePages: 0,
    };
  }
}
