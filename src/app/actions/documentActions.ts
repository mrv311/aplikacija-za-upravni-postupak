'use server';

import { supabaseServer } from '@/lib/supabase-server';
import { supabase as supabaseClient } from '@/lib/supabase';
import { revalidatePath } from 'next/cache';
import mammoth from 'mammoth';
// @ts-ignore
import WordExtractor from 'word-extractor';
import { google } from '@/lib/google';
import { generateText, embed } from 'ai';
import { extractVisualOrderedPdfText } from '@/lib/pdf-extractor';
import {
  META_DOC_TYPE,
  encodeDocLabel,
  decodeDocLabel,
  encodePredmetMetaUrl,
  decodePredmetMetaUrl,
  normalizeDateToIso,
  isKosuljicaRole,
  mergeKosuljicaNote,
  getIshodMeta,
  getPodrucjePraksaCategory,
  type IzvorTekstaTip,
  type PredmetExtendedMeta,
  type PredmetPodrucje,
  type PredmetIshod,
} from '@/lib/predmet-meta';
import { normalizeExtractedLegalText } from '@/lib/text-formatter';
import { invalidatePraksaCatalog } from '@/lib/rag';

const db = supabaseServer || supabaseClient;
// @ts-ignore
const ExtractorClass = WordExtractor.default || WordExtractor;
const wordExtractor = new ExtractorClass();

const OCR_SYSTEM_PROMPT = `Ti si precizni pravni OCR sustav za hrvatske upravne spise i skenirane dokumente.
Tvoj zadatak je vjerno i u potpunosti prepisati sav tekst sa skeniranog dokumenta ili slike:
- STROGO POŠTUJ VIZUALNI REDOSLIJED STRANICA, POGLAVLJA I ODLOMAKA: čitaj svaku stranicu točno odozgo prema dolje i s lijeva na desno (stranica 1, zatim stranica 2, ...). NIKADA ne preskači, ne spajaj i ne premještaj poglavlja (npr. I., II., III., Ad 1.), Ad 2.), 1., 2.) niti odlomke žalbe.
- Zadrži prazan redak između pojedinih odlomaka i poglavlja. Ako je ista stranica greškom skenirana dvaput zaredom, prepiši je samo jednom.
- Posebnu pozornost obrati na PRIJAMNI ŠTAMBILJ (pečat zaprimanja pisarnice Ministarstva ili prvostupanjskog tijela), zaglavlje, KLASU, URBROJ, datume donošenja, datume na prijamnom štambilju i dostavnici, iznose (EUR, m², m³), članke propisa te potpisnike.
- Ako se na dokumentu nalazi prijamni štambilj / pečat zaprimanja ili rukopisni datum primitka/dostave, obavezno ga istakni i prepiši s oznakom npr. [Prijamni štambilj / zaprimljeno: ...].
- Ne dodaj svoje komentare ni objašnjenja — vrati isključivo pročitani tekst dokumenta.`;

function resolveMediaType(fileName: string, providedMime?: string): string {
  if (providedMime && providedMime !== 'application/octet-stream') return providedMime;
  const ext = fileName.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    default:
      return 'application/pdf';
  }
}

export async function parseFileBufferWithOcrFallback(
  buffer: Buffer,
  fileName: string,
  mimeType?: string,
  forceDeepOcr = false
): Promise<{ rawText: string; izvorTeksta: IzvorTekstaTip }> {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const isImage = ['jpg', 'jpeg', 'png', 'webp'].includes(ext) || (mimeType || '').startsWith('image/');

  let rawText = '';
  let izvorTeksta: IzvorTekstaTip = 'Izvorni tekst';

  if (!forceDeepOcr && !isImage) {
    if (ext === 'pdf' || mimeType === 'application/pdf') {
      try {
        const pdfData = await extractVisualOrderedPdfText(buffer);
        rawText = pdfData.text || '';
      } catch (e) {
        console.warn('extractVisualOrderedPdfText fallback na Gemini OCR:', e);
      }
    } else if (ext === 'docx') {
      try {
        const mammothData = await mammoth.extractRawText({ buffer });
        rawText = mammothData.value || '';
      } catch {
        const doc = await wordExtractor.extract(buffer);
        rawText = doc.getBody() || '';
      }
    } else if (ext === 'doc') {
      const doc = await wordExtractor.extract(buffer);
      rawText = doc.getBody() || '';
    } else if (ext === 'txt') {
      rawText = buffer.toString('utf-8');
    }
  }

  const cleanCheck = rawText.replace(/\s+/g, '');
  if (forceDeepOcr || isImage || cleanCheck.length < 65) {
    if (ext === 'doc' || ext === 'docx') {
      // Word dokumenti nemaju slikovni OCR preko PDF mimeTypea ako su prazni
      if (!rawText.trim()) {
        throw new Error('Word dokument ne sadrži čitljiv tekst.');
      }
      return { rawText, izvorTeksta: 'Izvorni tekst' };
    }

    const mediaType = resolveMediaType(fileName, mimeType);
    const { text } = await generateText({
      model: google('gemini-3.8-flash'),
      system: OCR_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Prepiši sav vidljivi tekst iz ovog skeniranog upravnog dokumenta, uključujući zaglavlja, brojeve, tablice, pečate i datume:',
            },
            {
              type: 'file',
              data: buffer.toString('base64'),
              mediaType,
            },
          ],
        },
      ],
    });
    rawText = text || '';
    izvorTeksta = 'OCR sken';
  }

  return { rawText: normalizeExtractedLegalText(rawText.trim()), izvorTeksta };
}

function sanitizeStorageFileName(originalName: string): string {
  const cleaned = originalName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  return cleaned.slice(-90) || 'dokument.pdf';
}

const APPEAL_DATE_PROMPT = `Ti si pravni asistent za drugostupanjski upravni postupak (čl. 121. st. 1. ZUP-a).
Zadatak: iz teksta učitanog upravnog dokumenta utvrdi TOČAN DATUM KADA JE ŽALITELJ PREDAO ŽALBU (od tog dana počinje teći zakonski rok od 60 dana).

STROGA PRAVILA:
1. Traži datum na prijamnom štambilju PRVOSTUPANJSKOG TIJELA (Hrvatske vode, Grad Zagreb itd.) na samoj žalbi, datum predaje preporučene pošiljke pošti, ili izričiti navod u popratnom dopisu I. stupnja (npr. "stranka je dana ... podnijela žalbu", "žalba zaprimljena dana ...").
2. Ako je žalba predana IZRAVNO Ministarstvu (nema štambilja prvostupanjskog tijela, a na samoj žalbi je prijamni štambilj Ministarstva), uzmi taj datum.
3. STROGO PAZI DA NE ZAMIJENIŠ datum predaje žalbe s:
   - datumom donošenja prvostupanjskog rješenja protiv kojeg se izjavljuje žalba,
   - datumom kada je Ministarstvo NAKNADNO zaprimilo spis od Hrvatskih voda!
4. Ako dokument ne sadrži pouzdan datum predaje žalbe (npr. samo je prvostupanjsko rješenje bez žalbe/dopisa ili košuljica Ministarstva), vrati "".

Vrati ISKLJUČIVO valjani JSON:
{
  "datumPredajeZalbe": "YYYY-MM-DD ili ''",
  "izvor": "prijamni štambilj I. stupnja" | "preporučena pošta" | "popratni dopis I. stupnja" | "izravno Ministarstvo" | ""
}`;

function buildAppealDateSnippet(rawText: string): string {
  if (rawText.length <= 12000) return rawText;
  const chunks: string[] = [rawText.slice(0, 6000)];
  const regex = /(?:žalb|štambilj|primljen|zaprimljen|predan|preporuč|pošt)/gi;
  let match: RegExpExecArray | null;
  let lastEnd = 6000;
  while ((match = regex.exec(rawText)) !== null && chunks.join('\n').length < 13000) {
    if (match.index < lastEnd) continue;
    const start = Math.max(lastEnd, match.index - 200);
    const end = Math.min(rawText.length, match.index + 500);
    chunks.push(rawText.slice(start, end));
    lastEnd = end;
  }
  return chunks.join('\n...\n').slice(0, 14000);
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleanedRaw = (raw || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBrace = cleanedRaw.indexOf('{');
  const lastBrace = cleanedRaw.lastIndexOf('}');
  const cleaned =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleanedRaw.slice(firstBrace, lastBrace + 1)
      : cleanedRaw;
  return JSON.parse(cleaned) as Record<string, unknown>;
}

async function readPredmetMetaDoc(predmetId: string): Promise<{
  id: string | null;
  meta: PredmetExtendedMeta;
}> {
  const { data: metaDoc } = await db
    .from('dokumenti')
    .select('id, storage_url')
    .eq('predmet_id', predmetId)
    .eq('tip_dokumenta', META_DOC_TYPE)
    .maybeSingle();

  return {
    id: metaDoc?.id ?? null,
    meta: metaDoc ? decodePredmetMetaUrl(metaDoc.storage_url) : {},
  };
}

async function writePredmetMetaDoc(
  predmetId: string,
  metaDocId: string | null,
  nextMeta: PredmetExtendedMeta
) {
  const mergedUrl = encodePredmetMetaUrl(nextMeta);
  if (metaDocId) {
    await db.from('dokumenti').update({ storage_url: mergedUrl }).eq('id', metaDocId);
  } else {
    await db.from('dokumenti').insert({
      predmet_id: predmetId,
      tip_dokumenta: META_DOC_TYPE,
      storage_url: mergedUrl,
      raw_text: '',
    });
  }
}

async function tryDetectAndSaveAppealDate(
  predmetId: string,
  tipDokumenta: string,
  rawText: string
): Promise<{ datumPredajeZalbe: string; izvor: string } | null> {
  const roleLower = tipDokumenta.toLowerCase();
  if (
    isKosuljicaRole(roleLower) ||
    roleLower.includes('drugostup') ||
    roleLower.includes('odgovor na tužb')
  ) {
    return null;
  }

  try {
    const { id: metaDocId, meta: currentMeta } = await readPredmetMetaDoc(predmetId);
    if (currentMeta.datum_predaje_zalbe) {
      return null;
    }

    const snippet = buildAppealDateSnippet(rawText);
    const { text } = await generateText({
      model: google('gemini-3.8-flash'),
      system: APPEAL_DATE_PROMPT,
      prompt: `Vrsta dokumenta: ${tipDokumenta}\n\nSadržaj dokumenta:\n${snippet}`,
    });

    const parsed = extractJsonObject(text);
    const rawDate = typeof parsed.datumPredajeZalbe === 'string' ? parsed.datumPredajeZalbe : '';
    const isoDate = normalizeDateToIso(rawDate);
    if (!isoDate) return null;

    const rawIzvor = typeof parsed.izvor === 'string' ? parsed.izvor.trim() : '';
    const izvor = rawIzvor || 'učitani spis';
    await writePredmetMetaDoc(predmetId, metaDocId, {
      ...currentMeta,
      datum_predaje_zalbe: isoDate,
      datum_predaje_zalbe_izvor: izvor,
    });

    return { datumPredajeZalbe: isoDate, izvor };
  } catch (err) {
    console.warn('Napomena: automatska detekcija datuma predaje žalbe preskočena:', err);
    return null;
  }
}

const KOSULJICA_NOTES_PROMPT = `Ti si stručni pravni asistent za drugostupanjski upravni postupak u Ministarstvu (Republika Hrvatska).
Zadatak: pažljivo pregledaj priloženu **košuljicu spisa** i prepiši SVE korisnikove zabilješke — rukopisne bilješke (kemijska olovka, grafitna olovka, flomaster, potcrtano/zaokruženo), zalijepljene papiriće ili naknadno dodane PDF komentare/napomene po koricama (npr. "zastara", "NKD", "odbiti", "poništiti", "dopuna spisa", "šutnja", članci propisa, datumi itd.).
Nemoj prepisivati standardni tiskani tekst pisarničke bar-kod naljepnice (naziv Ministarstva, samu KLASU, tiskane zaglavne rubrike).

Vrati ISKLJUČIVO valjani JSON:
{
  "rukopisnaNapomena": "doslovni prijepis svih zabilješki na košuljici (više bilješki spoji točka-zarezom; ako ih nema, vrati '')"
}`;

async function tryDetectAndSaveKosuljicaNotes(
  predmetId: string,
  tipDokumenta: string,
  buffer: Buffer,
  fileName: string,
  mimeType: string | undefined,
  rawText: string
): Promise<string | null> {
  if (!isKosuljicaRole(tipDokumenta) && !isKosuljicaRole(fileName)) {
    return null;
  }

  try {
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const isVisualDoc =
      ['pdf', 'jpg', 'jpeg', 'png', 'webp'].includes(ext) ||
      (mimeType || '').startsWith('image/') ||
      mimeType === 'application/pdf';

    let jsonRaw = '';
    if (isVisualDoc) {
      const resolvedMime = resolveMediaType(fileName, mimeType);
      const { text } = await generateText({
        model: google('gemini-3.8-flash'),
        system: KOSULJICA_NOTES_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Prepiši sve rukopisne i naknadno dodane zabilješke s ove košuljice spisa (${fileName}):`,
              },
              {
                type: 'file',
                data: buffer.toString('base64'),
                mediaType: resolvedMime,
              },
            ],
          },
        ],
      });
      jsonRaw = text || '';
    } else if (rawText.trim()) {
      const { text } = await generateText({
        model: google('gemini-3.8-flash'),
        system: KOSULJICA_NOTES_PROMPT,
        prompt: rawText.slice(0, 12000),
      });
      jsonRaw = text || '';
    } else {
      return null;
    }

    const parsed = extractJsonObject(jsonRaw);
    const rukopisnaNapomena =
      typeof parsed.rukopisnaNapomena === 'string' ? parsed.rukopisnaNapomena.trim() : '';
    if (!rukopisnaNapomena) return null;

    const { id: metaDocId, meta: currentMeta } = await readPredmetMetaDoc(predmetId);
    const merged = mergeKosuljicaNote({
      currentNapomena: currentMeta.napomena || '',
      newNote: rukopisnaNapomena,
      isHandwrittenOrJacket: true,
      currentIsPureAutoSummary: true,
    });

    if (!merged.added) return null;

    await writePredmetMetaDoc(predmetId, metaDocId, {
      ...currentMeta,
      napomena: merged.napomena,
    });

    return rukopisnaNapomena;
  } catch (err) {
    console.warn('Napomena: automatska detekcija zabilješki s košuljice preskočena:', err);
    return null;
  }
}

export async function uploadAndParseDocument(formData: FormData) {
  const file = formData.get('file') as File | null;
  const predmetId = formData.get('predmetId') as string;
  const tipDokumenta = (formData.get('tipDokumenta') as string) || 'Prvostupanjsko rješenje';

  if (!file || !predmetId) {
    return { error: 'Nedostaju obavezni podaci (datoteka ili predmet).' };
  }

  try {
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let parsedResult: { rawText: string; izvorTeksta: IzvorTekstaTip };
    try {
      parsedResult = await parseFileBufferWithOcrFallback(buffer, file.name, file.type);
    } catch (ocrErr: any) {
      console.error('Greška pri ekstrakciji/OCR-u:', ocrErr);
      return {
        error: `Greška pri čitanju skena "${file.name}": ${ocrErr.message || 'Nečitljiv dokument.'}`,
      };
    }

    if (!parsedResult.rawText) {
      return {
        error: `Nije moguće izvući tekst iz datoteke "${file.name}". Provjerite je li datoteka ispravna.`,
      };
    }

    const safeName = sanitizeStorageFileName(file.name);
    const filePath = `${predmetId}/${Date.now()}_${safeName}`;

    const { error: uploadError } = await db.storage.from('spisi').upload(filePath, buffer, {
      contentType: resolveMediaType(file.name, file.type),
    });

    if (uploadError) {
      return { error: `Greška pri spremanju datoteke u pohranu: ${uploadError.message}` };
    }

    const { data: publicUrlData } = db.storage.from('spisi').getPublicUrl(filePath);

    const richLabel = encodeDocLabel({
      vrsta: tipDokumenta,
      izvorniNaziv: file.name,
      izvorTeksta: parsedResult.izvorTeksta,
      velicinaBajta: file.size,
    });

    const { data: insertedDoc, error: dbError } = await db
      .from('dokumenti')
      .insert({
        predmet_id: predmetId,
        tip_dokumenta: richLabel,
        storage_url: publicUrlData.publicUrl,
        raw_text: parsedResult.rawText,
      })
      .select()
      .single();

    if (dbError) {
      return { error: `Greška pri upisu dokumenta u bazu: ${dbError.message}` };
    }

    const detectedAppealDate = await tryDetectAndSaveAppealDate(
      predmetId,
      tipDokumenta,
      parsedResult.rawText
    );
    const detectedKosuljicaNote = await tryDetectAndSaveKosuljicaNotes(
      predmetId,
      tipDokumenta,
      buffer,
      file.name,
      file.type,
      parsedResult.rawText
    );

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    revalidatePath(`/predmeti/${predmetId}`);

    return {
      success: true,
      doc: insertedDoc,
      izvorTeksta: parsedResult.izvorTeksta,
      detectedDatumPredajeZalbe: detectedAppealDate?.datumPredajeZalbe || null,
      detectedDatumIzvor: detectedAppealDate?.izvor || null,
      detectedKosuljicaNote,
    };
  } catch (err: any) {
    console.error('uploadAndParseDocument Error:', err);
    return { error: err.message || 'Neočekivana greška na poslužitelju.' };
  }
}

export async function updateDocumentMetaAndText(
  docId: string,
  payload: {
    predmetId: string;
    rawText: string;
    vrsta: string;
  }
) {
  if (!docId || !payload.predmetId) {
    return { error: 'Nedostaje ID dokumenta ili predmeta.' };
  }

  try {
    const { data: existing, error: fetchErr } = await db
      .from('dokumenti')
      .select('tip_dokumenta, raw_text')
      .eq('id', docId)
      .single();

    if (fetchErr || !existing) {
      return { error: 'Dokument nije pronađen u bazi.' };
    }

    const prevMeta = decodeDocLabel(existing.tip_dokumenta);
    const textChanged = (existing.raw_text || '').trim() !== payload.rawText.trim();

    const updatedLabel = encodeDocLabel({
      vrsta: payload.vrsta || prevMeta.vrsta,
      izvorniNaziv: prevMeta.izvorniNaziv,
      izvorTeksta: textChanged ? 'Ručno uređeno' : prevMeta.izvorTeksta,
      velicinaPrikaz: prevMeta.velicinaPrikaz,
    });

    const { error: updateErr } = await db
      .from('dokumenti')
      .update({
        tip_dokumenta: updatedLabel,
        raw_text: payload.rawText,
      })
      .eq('id', docId);

    if (updateErr) {
      return { error: `Greška pri spremanju izmjena: ${updateErr.message}` };
    }

    revalidatePath(`/predmeti/${payload.predmetId}`);
    return { success: true, tip_dokumenta: updatedLabel };
  } catch (err: any) {
    return { error: err.message || 'Greška pri ažuriranju dokumenta.' };
  }
}

export async function rerunDeepOcr(docId: string, predmetId: string) {
  if (!docId) return { error: 'Nedostaje ID dokumenta.' };

  try {
    const { data: doc, error: fetchErr } = await db
      .from('dokumenti')
      .select('id, tip_dokumenta, storage_url')
      .eq('id', docId)
      .single();

    if (fetchErr || !doc || !doc.storage_url) {
      return { error: 'Izvorna datoteka nije dostupna za ponovni OCR.' };
    }

    const prevMeta = decodeDocLabel(doc.tip_dokumenta);
    const response = await fetch(doc.storage_url);
    if (!response.ok) {
      return { error: 'Nije moguće preuzeti izvornu datoteku iz pohrane.' };
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const fileName = prevMeta.izvorniNaziv || doc.storage_url.split('/').pop() || 'sken.pdf';
    const contentType = response.headers.get('content-type') || undefined;

    const { rawText } = await parseFileBufferWithOcrFallback(buffer, fileName, contentType, true);
    if (!rawText) {
      return { error: 'Ponovni AI OCR nije uspio pročitati tekst.' };
    }

    const updatedLabel = encodeDocLabel({
      vrsta: prevMeta.vrsta,
      izvorniNaziv: prevMeta.izvorniNaziv,
      izvorTeksta: 'OCR sken',
      velicinaPrikaz: prevMeta.velicinaPrikaz,
    });

    const { error: updErr } = await db
      .from('dokumenti')
      .update({
        raw_text: rawText,
        tip_dokumenta: updatedLabel,
      })
      .eq('id', docId);

    if (updErr) {
      return { error: `Greška pri spremanju novog OCR teksta: ${updErr.message}` };
    }

    revalidatePath(`/predmeti/${predmetId}`);
    return { success: true, rawText, tip_dokumenta: updatedLabel };
  } catch (err: any) {
    return { error: err.message || 'Greška pri ponovnom OCR čitanju.' };
  }
}

/**
 * Brzo ponovno čitanje već učitanog PDF-a u točnom vizualnom redoslijedu stranica i poglavlja
 * (bez sporog AI OCR-a — ispravlja izmiješane odlomke iz skeniranih PDF-ova s ugrađenim OCR slojem).
 */
export async function reextractPdfVisualOrder(docId: string, predmetId: string) {
  if (!docId) return { error: 'Nedostaje ID dokumenta.' };

  try {
    const { data: doc, error: fetchErr } = await db
      .from('dokumenti')
      .select('id, tip_dokumenta, storage_url')
      .eq('id', docId)
      .single();

    if (fetchErr || !doc || !doc.storage_url || !doc.storage_url.startsWith('http')) {
      return { error: 'Izvorna PDF datoteka nije dostupna u pohrani.' };
    }

    const prevMeta = decodeDocLabel(doc.tip_dokumenta);
    const response = await fetch(doc.storage_url);
    if (!response.ok) {
      return { error: 'Nije moguće preuzeti izvornu PDF datoteku iz pohrane.' };
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const fileName = prevMeta.izvorniNaziv || doc.storage_url.split('/').pop() || 'dokument.pdf';
    const contentType = response.headers.get('content-type') || 'application/pdf';

    const { rawText, izvorTeksta } = await parseFileBufferWithOcrFallback(
      buffer,
      fileName,
      contentType,
      false
    );

    if (!rawText || rawText.trim().length < 20) {
      return { error: 'Nije bilo moguće izdvojiti tekst iz PDF datoteke. Pokušajte „Ponovi AI OCR“.' };
    }

    const updatedLabel = encodeDocLabel({
      vrsta: prevMeta.vrsta,
      izvorniNaziv: prevMeta.izvorniNaziv,
      izvorTeksta,
      velicinaPrikaz: prevMeta.velicinaPrikaz,
    });

    const { error: updErr } = await db
      .from('dokumenti')
      .update({
        raw_text: rawText,
        tip_dokumenta: updatedLabel,
      })
      .eq('id', docId);

    if (updErr) {
      return { error: `Greška pri spremanju ispravljenog teksta: ${updErr.message}` };
    }

    revalidatePath(`/predmeti/${predmetId}`);
    return { success: true, rawText, tip_dokumenta: updatedLabel };
  } catch (err: any) {
    return { error: err.message || 'Greška pri ponovnom čitanju redoslijeda PDF-a.' };
  }
}

export async function deleteDocument(id: string, storageUrl: string) {
  try {
    const { data: docRow } = await db
      .from('dokumenti')
      .select('predmet_id')
      .eq('id', id)
      .maybeSingle();

    const { error: dbError } = await db.from('dokumenti').delete().eq('id', id);

    if (dbError) {
      return { error: `Greška pri brisanju iz baze: ${dbError.message}` };
    }

    if (storageUrl && storageUrl.includes('/spisi/')) {
      const rawPath = storageUrl.split('/spisi/')[1];
      if (rawPath) {
        const cleanPath = decodeURIComponent(rawPath.split('?')[0]);
        await db.storage.from('spisi').remove([cleanPath]);
      }
    }

    revalidatePath('/');
    revalidatePath('/arhiva');
    if (docRow?.predmet_id) {
      revalidatePath(`/predmeti/${docRow.predmet_id}`);
    }

    return { success: true };
  } catch (err: any) {
    console.error('deleteDocument Error:', err);
    return { error: err.message || 'Neočekivana greška pri brisanju.' };
  }
}

function chunkPraksaText(text: string, maxSize = 1400, overlap = 200): string[] {
  const clean = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (clean.length <= maxSize) return [clean];

  const chunks: string[] = [];
  let currentIndex = 0;

  while (currentIndex < clean.length) {
    let endIndex = currentIndex + maxSize;
    if (endIndex >= clean.length) {
      chunks.push(clean.substring(currentIndex).trim());
      break;
    }

    const window = clean.substring(endIndex - 120, endIndex);
    const match = window.match(/[.!?]\s/);
    if (match && match.index !== undefined) {
      endIndex = endIndex - 120 + match.index + 1;
    } else {
      const lastSpace = clean.lastIndexOf(' ', endIndex);
      if (lastSpace > currentIndex + maxSize / 2) {
        endIndex = lastSpace;
      }
    }

    const chunk = clean.substring(currentIndex, endIndex).trim();
    if (chunk.length > 40) chunks.push(chunk);
    currentIndex = endIndex - overlap;
  }

  return chunks;
}

/**
 * Korak 1: GDPR anonimizacija dokumenta spisa za pregled prije trajnog upisa u Bazu prakse.
 */
export async function previewAnonymizedForPraksa(params: {
  docId?: string;
  overrideText?: string;
  predmetId: string;
  podrucje: PredmetPodrucje;
  ishod: PredmetIshod;
  godina?: string;
}) {
  try {
    let sourceText = params.overrideText || '';
    if (!sourceText && params.docId) {
      const { data: doc, error } = await db
        .from('dokumenti')
        .select('raw_text, tip_dokumenta')
        .eq('id', params.docId)
        .single();

      if (error || !doc || !doc.raw_text) {
        return { error: 'Odabrani dokument nema čitljiv tekst za anonimizaciju.' };
      }
      sourceText = doc.raw_text;
    }

    if (!sourceText.trim()) {
      return { error: 'Nema čitljivog teksta za anonimizaciju.' };
    }

    const preSanitized = sourceText
      .replace(/\b\d{11}\b/g, '[OIB]')
      .replace(/\bHR\d{19}\b/g, '[IBAN]')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[E-MAIL]');

    const { text: jsonResponse } = await generateText({
      model: google('gemini-3.8-flash'),
      system: `Ti si stručni GDPR pravni asistent u Republici Hrvatskoj.
Vrati ISKLJUČIVO valjani JSON objekt s poljima:
{
  "anonymizedParty": "npr. I. H. ili G. H. d.o.o.",
  "location": "grad/mjesto ako se spominje ili prazan string",
  "anonymizedText": "potpuni anonimizirani tekst rješenja"
}
Pravila anonimizacije:
1. Fizičke osobe u svim padežima zamijeni inicijalima (npr. Ivan Horvat -> I. H.).
2. Privatne pravne osobe zamijeni inicijalima i oblikom (npr. Gradnja Plus d.o.o. -> G. P. d.o.o.).
3. Javnopravna tijela (Hrvatske vode, Ministarstvo..., Grad..., upravni sudovi) NE anonimizirati!
4. Ulicu i kućni broj zamijeni s [Adresa], ali grad/naselje ostavi.
5. Sav pravni meritum, članke zakona, obrazloženje i iznose zadrži u cijelosti!`,
      prompt: preSanitized.slice(0, 35000),
    });

    const cleanedJson = jsonResponse
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    let parsed: { anonymizedParty?: string; location?: string; anonymizedText?: string } = {};
    try {
      parsed = JSON.parse(cleanedJson);
    } catch {
      parsed = {
        anonymizedParty: 'N. N.',
        location: '',
        anonymizedText: preSanitized,
      };
    }

    const year = params.godina || new Date().getFullYear().toString();
    const catFull = getPodrucjePraksaCategory(params.podrucje);
    const party = (parsed.anonymizedParty || 'N. N.').trim();
    const loc = (parsed.location || '').trim();
    const ishodShort =
      params.ishod === 'Poništeno rješenje'
        ? 'poništeno rješenje'
        : params.ishod === 'Odbijena žalba'
        ? 'odbijena žalba'
        : (getIshodMeta(params.ishod)?.shortLabel || params.ishod).toLowerCase();

    const proposedTitle = `[${catFull} - ${year}] ${party}${loc ? ' - ' + loc : ''} - ${ishodShort}`;

    return {
      success: true,
      proposedTitle,
      anonymizedText: parsed.anonymizedText || preSanitized,
    };
  } catch (err: any) {
    console.error('previewAnonymizedForPraksa Error:', err);
    return { error: err.message || 'Greška prilikom GDPR anonimizacije.' };
  }
}

/**
 * Korak 2: Vektorizacija (3072 dimenzije) i upis pregledane anonimizirane odluke u `praksa` tablicu.
 */
export async function confirmPublishToPraksa(params: {
  predmetId: string;
  nazivDatoteke: string;
  anonymizedText: string;
}) {
  const title = params.nazivDatoteke.trim();
  const content = params.anonymizedText.trim();

  if (!title || content.length < 60) {
    return { error: 'Naziv odluke i anonimizirani tekst su obavezni.' };
  }

  try {
    const { data: existing } = await db
      .from('praksa')
      .select('id')
      .eq('naziv_datoteke', title)
      .limit(1);

    if (existing && existing.length > 0) {
      return { error: `Odluka pod nazivom "${title}" već postoji u Bazi prakse.` };
    }

    const chunks = chunkPraksaText(content);
    for (let i = 0; i < chunks.length; i++) {
      const { embedding } = await embed({
        model: google.textEmbeddingModel('gemini-embedding-001'),
        value: chunks[i],
        providerOptions: {
          google: { outputDimensionality: 3072, taskType: 'RETRIEVAL_DOCUMENT' },
        },
      });

      const { error: insErr } = await db.from('praksa').insert({
        naziv_datoteke: title,
        sadrzaj: chunks[i],
        chunk_index: i,
        ukupno_chunkova: chunks.length,
        embedding,
      });

      if (insErr) {
        return { error: `Greška pri spremanju dijela ${i + 1} u bazu prakse: ${insErr.message}` };
      }
    }

    // Označi u metapodacima predmeta da je rješenje ugrađeno u Bazu prakse
    const { data: metaRow } = await db
      .from('dokumenti')
      .select('id, storage_url')
      .eq('predmet_id', params.predmetId)
      .eq('tip_dokumenta', META_DOC_TYPE)
      .maybeSingle();

    const currentMeta = metaRow ? decodePredmetMetaUrl(metaRow.storage_url) : {};
    const updatedMetaUrl = encodePredmetMetaUrl({
      ...currentMeta,
      poslano_u_praksu: true,
    });

    if (metaRow) {
      await db.from('dokumenti').update({ storage_url: updatedMetaUrl }).eq('id', metaRow.id);
    } else {
      await db.from('dokumenti').insert({
        predmet_id: params.predmetId,
        tip_dokumenta: META_DOC_TYPE,
        storage_url: updatedMetaUrl,
        raw_text: '',
      });
    }

    invalidatePraksaCatalog();
    revalidatePath('/baza-prakse');
    revalidatePath('/savjetnik');
    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath(`/predmeti/${params.predmetId}`);

    return { success: true, chunkCount: chunks.length };
  } catch (err: any) {
    console.error('confirmPublishToPraksa Error:', err);
    return { error: err.message || 'Greška pri upisu odluke u Bazu prakse.' };
  }
}
