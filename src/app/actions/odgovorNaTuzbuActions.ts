'use server';

import fs from 'fs';
import path from 'path';
import mammoth from 'mammoth';
import { extractVisualOrderedPdfText } from '@/lib/pdf-extractor';
// @ts-ignore
import WordExtractor from 'word-extractor';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { google } from '@/lib/google';
import { generateText } from 'ai';
import { E_KOMUNIKACIJA_PATH } from '@/lib/upravni-sporovi';
import {
  findLinkedZupRjesenjeForQuery,
  type PovezanoRjesenjeWithDoc,
} from '@/lib/spor-zup-matcher';
import {
  searchKnowledge,
  buildCaseRetrievalQuery,
  formatZakoni,
  formatPraksa,
} from '@/lib/rag';
const wordExtractor = new WordExtractor();

export interface ExtractedDocResult {
  success: boolean;
  filename: string;
  text?: string;
  charCount?: number;
  pageCount?: number;
  isOcr?: boolean;
  error?: string;
}

/**
 * Univerzalni čitač teksta za sve formate (.pdf sa i bez teksta/sken, .docx, .doc, .txt)
 */
async function extractTextFromAnyDocumentBuffer(
  buffer: Buffer,
  filename: string
): Promise<{ text: string; pageCount?: number; isOcr?: boolean }> {
  const nameLower = filename.toLowerCase();

  // 1. Stariji .doc format (Word 97-2003)
  if (nameLower.endsWith('.doc') && !nameLower.endsWith('.docx')) {
    try {
      const extracted = await wordExtractor.extract(buffer);
      const docBody = extracted.getBody().trim();
      if (docBody) {
        return { text: docBody };
      }
    } catch (docErr) {
      console.warn('WordExtractor greška:', docErr);
    }
  }

  // 2. Noviji .docx format
  if (nameLower.endsWith('.docx')) {
    try {
      const parsed = await mammoth.extractRawText({ buffer });
      if (parsed.value && parsed.value.trim()) {
        return { text: parsed.value.trim() };
      }
    } catch (docxErr) {
      console.warn('Mammoth docx greška:', docxErr);
    }
  }

  // 3. PDF format
  if (nameLower.endsWith('.pdf')) {
    let fastText = '';
    let pageCount: number | undefined = undefined;

    try {
      const parsed = await extractVisualOrderedPdfText(buffer);
      fastText = (parsed.text || '').trim();
      pageCount = parsed.numpages;
    } catch (pdfErr) {
      console.warn('extractVisualOrderedPdfText nije uspio (vjerojatno sken):', pdfErr);
    }

    // Ako PDF ima ugrađen tekstualni sloj, vrati ga odmah
    if (fastText.length > 80) {
      return { text: fastText, pageCount, isOcr: false };
    }

    // Ako je skenirani PDF (slika bez OCR sloja), koristi Gemini 3.8 Flash OCR!
    try {
      const apiKey =
        process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
        process.env.GOOGLE_API_KEY ||
        process.env.GOOGLE_GEMINI_KEY;

      if (apiKey) {
        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({ model: 'gemini-3.8-flash' });

        const result = await model.generateContent([
          'Ti si visoko precizan OCR sustav za sudske spise i upravne postupke u Republici Hrvatskoj. Prepiši sav tekst iz ovog skeniranog dokumenta (izvornik rješenja, tužbe ili žalbe). Vrati točan tekst dokumenta bez svojih komentara.',
          {
            inlineData: {
              data: buffer.toString('base64'),
              mimeType: 'application/pdf',
            },
          },
        ]);

        const ocrText = result.response.text().trim();
        if (ocrText && ocrText.length > 30) {
          return { text: ocrText, pageCount, isOcr: true };
        }
      }
    } catch (ocrErr) {
      console.error('Gemini OCR greška:', ocrErr);
    }

    if (fastText) {
      return { text: fastText, pageCount, isOcr: false };
    }
  }

  // 4. Tekstualni zapis (TXT ili sirovi fallback)
  const fallback = buffer.toString('utf-8').trim();
  return { text: fallback };
}

/**
 * Parsira prenesenu datoteku (.pdf, .docx, .doc, .txt) i vraća čisti tekst za pravnu analizu
 */
export async function parseDocumentTextAction(formData: FormData): Promise<ExtractedDocResult> {
  try {
    const file = formData.get('file') as File | null;
    if (!file) {
      return { success: false, filename: '', error: 'Datoteka nije priložena.' };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const { text, pageCount, isOcr } = await extractTextFromAnyDocumentBuffer(buffer, file.name);

    const cleanText = text.replace(/\r\n/g, '\n').trim();

    if (!cleanText || cleanText.length < 5) {
      return {
        success: false,
        filename: file.name,
        error: `Datoteka "${file.name}" ne sadrži prepoznatljiv tekst. Ako je riječ o skeniranom dokumentu niske kvalitete, provjerite čitljivost.`,
      };
    }

    return {
      success: true,
      filename: file.name,
      text: cleanText,
      charCount: cleanText.length,
      pageCount,
      isOcr,
    };
  } catch (err: any) {
    console.error('Greška pri parsiranju priložene datoteke:', err);
    return {
      success: false,
      filename: '',
      error: err.message || 'Neuspjelo čitanje teksta iz datoteke.',
    };
  }
}

export interface CourtFolderFileItem {
  name: string;
  role: 'tuzba' | 'rjesenje' | 'dopis' | 'potvrda' | 'prilog' | 'ostalo';
  sizeBytes: number;
}

/**
 * Automatski pretražuje mapu na OneDrive-u (e_komunikacija sa sudovima)
 * i pronalazi mapu spora prema poslovnom broju ili prezimenu tužitelja.
 */
export async function findOneDriveCourtFilesAction(
  poslovniBroj?: string,
  tuzitelj?: string
): Promise<{
  success: boolean;
  folderName?: string;
  files?: CourtFolderFileItem[];
  error?: string;
}> {
  try {
    if (!fs.existsSync(E_KOMUNIKACIJA_PATH)) {
      return { success: false, error: 'Putanja e-Komunikacije na disku nije dostupna.' };
    }

    const entries = fs.readdirSync(E_KOMUNIKACIJA_PATH, { withFileTypes: true });
    const dirNames = entries.filter((e) => e.isDirectory()).map((e) => e.name);

    // Normalizacija za pretragu
    const numMatch = poslovniBroj ? poslovniBroj.match(/\d+[\/-]\d+/) || poslovniBroj.match(/\d+/) : null;
    const numClean = numMatch ? numMatch[0].replace(/[^0-9]/g, '') : '';
    const tuziteljWords = (tuzitelj || '')
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((w) => w.length > 3);

    let matchedFolder: string | null = null;

    for (const d of dirNames) {
      const dLower = d.toLowerCase();
      const dClean = dLower.replace(/[^0-9a-zA-Z]/g, '');

      // Provjera poslovnog broja
      if (numClean && numClean.length >= 3 && dClean.includes(numClean)) {
        matchedFolder = d;
        break;
      }

      // Provjera riječi iz imena/prezimena
      for (const w of tuziteljWords) {
        if (dLower.includes(w)) {
          matchedFolder = d;
          break;
        }
      }
      if (matchedFolder) break;
    }

    if (!matchedFolder) {
      return { success: false, error: 'Nije pronađena odgovarajuća mapa na e-Komunikaciji.' };
    }

    const folderPath = path.join(E_KOMUNIKACIJA_PATH, matchedFolder);
    const folderFiles = fs.readdirSync(folderPath, { withFileTypes: true });

    const files: CourtFolderFileItem[] = [];

    for (const f of folderFiles) {
      if (!f.isFile()) continue;
      const fLower = f.name.toLowerCase();

      let role: CourtFolderFileItem['role'] = 'ostalo';
      if (
        fLower.includes('tužba') ||
        fLower.includes('tuzba') ||
        (fLower.includes('podnesak') && !fLower.includes('prilog'))
      ) {
        role = 'tuzba';
      } else if (
        fLower.includes('rješenje') ||
        fLower.includes('rjesenje') ||
        fLower.includes('presuda') ||
        fLower.includes('odluka')
      ) {
        role = 'rjesenje';
      } else if (fLower.includes('dopis') || fLower.includes('nalog')) {
        role = 'dopis';
      } else if (fLower.includes('potvrda')) {
        role = 'potvrda';
      } else if (fLower.includes('prilog')) {
        role = 'prilog';
      }

      let sizeBytes = 0;
      try {
        const stats = fs.statSync(path.join(folderPath, f.name));
        sizeBytes = stats.size;
      } catch {
        // zanemari
      }

      files.push({
        name: f.name,
        role,
        sizeBytes,
      });
    }

    // Sortiraj tako da tužba i rješenja budu na vrhu
    files.sort((a, b) => {
      const order = { tuzba: 0, rjesenje: 1, dopis: 2, potvrda: 3, prilog: 4, ostalo: 5 };
      return order[a.role] - order[b.role];
    });

    return {
      success: true,
      folderName: matchedFolder,
      files,
    };
  } catch (err: any) {
    console.error('Greška pri pretrazi mapa e-Komunikacije:', err);
    return { success: false, error: err.message || 'Greška pri pretraživanju mapa.' };
  }
}

/**
 * Učitava i parsira tekst datoteke iz pronađene OneDrive e-Komunikacija mape (podržava i skenirani OCR)
 */
export async function loadOneDriveCourtFileAction(
  folderName: string,
  fileName: string
): Promise<ExtractedDocResult> {
  try {
    const safeFolder = path.basename(folderName);
    const safeFile = path.basename(fileName);
    const fullPath = path.join(E_KOMUNIKACIJA_PATH, safeFolder, safeFile);

    if (!fs.existsSync(fullPath)) {
      return { success: false, filename: safeFile, error: 'Datoteka ne postoji na disku.' };
    }

    const buffer = fs.readFileSync(fullPath);
    const { text, pageCount, isOcr } = await extractTextFromAnyDocumentBuffer(buffer, safeFile);

    const cleanText = text.replace(/\r\n/g, '\n').trim();

    if (!cleanText || cleanText.length < 5) {
      return {
        success: false,
        filename: safeFile,
        error: `Datoteka "${safeFile}" ne sadrži prepoznatljiv tekst.`,
      };
    }

    return {
      success: true,
      filename: safeFile,
      text: cleanText,
      charCount: cleanText.length,
      pageCount,
      isOcr,
    };
  } catch (err: any) {
    console.error('Greška pri čitanju datoteke s diska:', err);
    return {
      success: false,
      filename: fileName,
      error: err.message || 'Neuspjelo učitavanje datoteke s diska.',
    };
  }
}

/**
 * Pretražuje povezane podatke iz evidencije drugostupanjskih upravnih predmeta (ZUP)
 */
export async function findLinkedZupPredmetAction(
  klasaOrUpIi?: string,
  stranka?: string,
  oib?: string
): Promise<PovezanoRjesenjeWithDoc | null> {
  try {
    if (!klasaOrUpIi && !stranka && !oib) return null;
    return await findLinkedZupRjesenjeForQuery({
      pobijaniAkt: klasaOrUpIi,
      prvostupanjskiAkt: klasaOrUpIi,
      tuzitelj: stranka,
      oib,
      includeDocText: true,
    });
  } catch (err) {
    console.warn('Greška pri dohvatu povezanog ZUP predmeta:', err);
    return null;
  }
}

export interface GenerateAiOdgovorParams {
  tuzitelj: string;
  sud: string;
  poslovniBroj: string;
  vrstaSpora: string;
  predmet: string;
  sazetakTuzbe?: string;
  pobijaniAkt?: string;
  dodatneUpute?: string;
  // Meritum: Izvorni tekstovi
  tuzbaTekst?: string;
  rjesenjeTekst?: string;
  zupPodaci?: string;
}

export interface GenerateAiOdgovorResult {
  success: boolean;
  tekst?: string;
  analizaTuzbe?: string;
  error?: string;
}

export async function generateAiOdgovorAction(
  params: GenerateAiOdgovorParams
): Promise<GenerateAiOdgovorResult> {
  try {
    const hasDocuments = Boolean(params.tuzbaTekst || params.rjesenjeTekst);

    // Hibridni RAG iz baze važećih propisa (zakoni) i baze sudske/upravne prakse (praksa)
    const ragDocsForQuery: Array<{ tip_dokumenta: string; raw_text: string }> = [];
    if (params.tuzbaTekst?.trim()) {
      ragDocsForQuery.push({ tip_dokumenta: 'Tužba (žalba)', raw_text: params.tuzbaTekst });
    }
    if (params.rjesenjeTekst?.trim()) {
      ragDocsForQuery.push({ tip_dokumenta: 'Pobijano rješenje', raw_text: params.rjesenjeTekst });
    }

    const baseQuery = [
      params.predmet,
      params.vrstaSpora,
      params.sazetakTuzbe,
      params.dodatneUpute,
      'odgovor na tužbu troškovi upravnog spora čl. 79. ZUS',
    ]
      .filter(Boolean)
      .join(' | ');

    const semanticQuery = buildCaseRetrievalQuery(
      baseQuery,
      ragDocsForQuery,
      [params.sazetakTuzbe, params.dodatneUpute].filter(Boolean).join(' | ')
    );

    const extraRefsCorpus = [
      params.tuzbaTekst?.slice(0, 18000) || '',
      params.rjesenjeTekst?.slice(0, 15000) || '',
      params.zupPodaci?.slice(0, 3000) || '',
    ]
      .filter(Boolean)
      .join('\n\n');

    let zakoniKontekst = '';
    let praksaKontekst = '';
    try {
      const ragRes = await searchKnowledge(semanticQuery, {
        zakoniCount: 10,
        praksaCount: 8,
        extraTextForRefs: extraRefsCorpus,
        filterScope: 'sve',
        napomena: [params.predmet, params.sazetakTuzbe, params.dodatneUpute]
          .filter(Boolean)
          .join(' | '),
        zalbaText: params.tuzbaTekst || '',
        preferAdvisorDecisions: false,
      });
      zakoniKontekst = formatZakoni(ragRes.zakoni);
      praksaKontekst = formatPraksa(ragRes.praksa);
    } catch (ragErr) {
      console.warn('RAG upozorenje kod generiranja odgovora na tužbu:', ragErr);
    }

    const docContext = `
${params.tuzbaTekst ? `=== IZVORNI TEKST TUŽBE (odvjetnik / tužitelj) ===\n${params.tuzbaTekst.slice(0, 15000)}\n=== KRAJ TEKSTA TUŽBE ===` : ''}

${params.rjesenjeTekst ? `=== IZVORNI TEKST POBIJANOG RJEŠENJA / SPISA ===\n${params.rjesenjeTekst.slice(0, 15000)}\n=== KRAJ TEKSTA RJEŠENJA ===` : ''}

${params.zupPodaci ? `=== PODACI IZ DRUGOSTUPANJSKOG PREDMETA MINISTARSTVA ===\n${params.zupPodaci}\n` : ''}
`;

    const prompt = `Ti si viši pravni savjetnik u Ministarstvu zaštite okoliša i zelene tranzicije Republike Hrvatske.
Tvoj zadatak je sastaviti VISOKOSTRUČNO, PODROBNO I MERITUMSKO obrazloženje za službeni "ODGOVOR NA TUŽBU" u upravnom sporu pred Upravnim sudom.

PODACI O SPORU:
- Sud: ${params.sud || 'Upravni sud'}
- Poslovni broj suda: ${params.poslovniBroj || 'Us I-'}
- Tužitelj: ${params.tuzitelj}
- Tuženik: Republika Hrvatska, Ministarstvo zaštite okoliša i zelene tranzicije
- Vrsta spora: ${params.vrstaSpora || 'Upravni spor'}
- Predmet spora / upravna stvar: ${params.predmet || 'upravna stvar'}
${params.pobijaniAkt ? `- Pobijani akt / rješenje: ${params.pobijaniAkt}` : ''}
${params.sazetakTuzbe ? `- Prethodna napomena / sažetak: ${params.sazetakTuzbe}` : ''}
${params.dodatneUpute ? `- POSEBNE UPUTE I FOKUS ODVJETNIKA/SAVJETNIKA MINISTARSTVA: ${params.dodatneUpute}` : ''}

${hasDocuments ? `PRILOŽENI IZVORNI DOKUMENTI:\n${docContext}` : ''}

MJERODAVNI ČLANCI VAŽEĆIH PROPISA IZ BAZE ZAKONA:
<zakoni>
${zakoniKontekst || 'Nisu dohvaćeni dodatni članci.'}
</zakoni>

STVARNA UPRAVNA I SUDSKA PRAKSA IZ BAZE PRAKSE (PRESUDE UPRAVNIH SUDOVA, VUSRH I RJEŠENJA II. STUPNJA):
<praksa>
${praksaKontekst || 'Nema pronađene srodne prakse u bazi.'}
</praksa>

UPUTE ZA SASTAVLJANJE OBRAZLOŽENJA:
1. Stil mora biti besprijekoran, autoritativan, stručan, dosljedan hrvatskoj upravnosudskoj praksi i Zakonu o upravnim sporovima („Narodne novine“, broj: 36/24 i 39/26).
2. Piši iz perspektive tuženika ("Tuženik u cijelosti osporava...", "Tuženik ističe...", "Tuženik predlaže...").
3. STROGO OSLANJANJE NA BAZU ZAKONA I PRAKSE:
   - Pozivaj se na točne članke iz <zakoni> i stvarna pravna shvaćanja te presude iz <praksa>.
   - NIKADA ne izmišljaj poslovne brojeve sudskih presuda ili članke zakona koji nisu navedeni u izvorima!
4. Ako su priloženi tekst tužbe i/ili rješenja:
   - IZVUCI TOČNE navode tužitelja (npr. pogrešno utvrđeno činjenično stanje, prigovor zastare, osporavanje statusa obveznika/fiducijara, prigovor nenadležnosti, troškovi).
   - ARGUMENTIRANO IH POBIJ točku po točku, pozivajući se na točne činjenice iz pobijanog rješenja i mjerodavne članke iz <zakoni>.
5. Strukturiraj tekst u 4 cjeline označene rimskim brojevima (I., II., III., IV.), s jasnim odlomcima odvojenim praznim redom:
   - I. Prikaz tužbe i tužbenih navoda (točan sažetak onoga što tužitelj traži, koje rješenje pobija i na čemu temelji tužbu).
   - II. Očitovanje tuženika po tužbenim navodima (meritum: detaljno pobijanje svakog razloga iz tužbe uz pozivanje na dokaze u spisu i mjerodavno materijalno pravo iz <zakoni>).
   - III. Sudska praksa i troškovi upravnog spora (referenca na relevantnu praksu upravnih sudova i VUSRH iz <praksa>, te obrazloženje neosnovanosti zahtjeva za troškove postupka sukladno članku 79. ZUS-a).
   - IV. Zaključak i prijedlog sudu (jasan prijedlog da Sud odbije tužbeni zahtjev tužitelja u cijelosti kao neosnovan, te odbije zahtjev za naknadom troškova spora).
6. Vrati ISKLJUČIVO čisti tekst odlomaka (bez zaglavlja KLASA/URBROJ, bez "Zagreb,", bez "S poštovanjem", bez potpisa i bez spominjanja internih XML oznaka, jer se tekst automatski uklapa u Word predložak).`;

    const { text } = await generateText({
      model: google('gemini-3.8-flash'),
      prompt,
    });

    const cleanedText = text
      .replace(/^```[\w]*\n?/gm, '')
      .replace(/\n?```$/gm, '')
      .trim();

    return {
      success: true,
      tekst: cleanedText,
    };
  } catch (err: any) {
    console.error('Greška pri AI generiranju odgovora na tužbu:', err);
    return {
      success: false,
      error: err.message || 'Neuspjelo generiranje teksta pomoću AI-ja.',
    };
  }
}
