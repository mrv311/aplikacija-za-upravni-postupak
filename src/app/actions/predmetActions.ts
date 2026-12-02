'use server';

import fs from 'fs';
import path from 'path';
import { supabaseServer } from '@/lib/supabase-server';
import { supabase } from '@/lib/supabase';
import { revalidatePath } from 'next/cache';
import { google } from '@/lib/google';
import { generateText } from 'ai';
import {
  META_DOC_TYPE,
  SLUZBENICI_DOC_TYPE,
  encodePredmetMetaUrl,
  decodePredmetMetaUrl,
  guessDocRoleFromFilename,
  getInitials,
  normalizeDateToIso,
  normalizePodrucjeValue,
  type PredmetExtendedMeta,
  type PredmetFaza,
  type PredmetIshod,
  type PredmetPodrucje,
  type NadlezniPostupakStatus,
  type Sluzbenik,
  type ParafZapis,
} from '@/lib/predmet-meta';
import {
  parseFileBufferWithOcrFallback,
  uploadAndParseDocument,
  previewAnonymizedForPraksa,
  confirmPublishToPraksa,
} from '@/app/actions/documentActions';

const db = supabaseServer || supabase;
const SLUZBENICI_FILE_PATH = path.join(process.cwd(), 'src', 'data', 'sluzbenici.json');

/**
 * Dohvaća popis službenika iz baze (ili lokalne JSON datoteke).
 */
export async function getSluzbeniciAction(): Promise<Sluzbenik[]> {
  try {
    const { data: row } = await db
      .from('dokumenti')
      .select('raw_text')
      .is('predmet_id', null)
      .eq('tip_dokumenta', SLUZBENICI_DOC_TYPE)
      .maybeSingle();

    if (row?.raw_text) {
      const parsed = JSON.parse(row.raw_text);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fallback na lokalnu datoteku
  }

  try {
    if (fs.existsSync(SLUZBENICI_FILE_PATH)) {
      const raw = fs.readFileSync(SLUZBENICI_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}

  return [];
}

/**
 * Sprema ažurirani popis službenika u lokalnu datoteku i u Supabase.
 */
export async function saveSluzbeniciAction(sluzbenici: Sluzbenik[]) {
  const normalized: Sluzbenik[] = (sluzbenici || [])
    .filter((s) => s && s.imePrezime && s.imePrezime.trim().length > 0)
    .map((s) => ({
      id: s.id || `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      imePrezime: s.imePrezime.trim(),
      radnoMjesto: (s.radnoMjesto || '').trim(),
      inicijali: (s.inicijali || getInitials(s.imePrezime)).trim().toUpperCase(),
      aktivan: s.aktivan !== false,
    }));

  try {
    const dir = path.dirname(SLUZBENICI_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(SLUZBENICI_FILE_PATH, JSON.stringify(normalized, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Upozorenje pri zapisu sluzbenici.json:', err);
  }

  try {
    const { data: existing } = await db
      .from('dokumenti')
      .select('id')
      .is('predmet_id', null)
      .eq('tip_dokumenta', SLUZBENICI_DOC_TYPE)
      .maybeSingle();

    const jsonStr = JSON.stringify(normalized);
    if (existing?.id) {
      await db.from('dokumenti').update({ raw_text: jsonStr }).eq('id', existing.id);
    } else {
      await db.from('dokumenti').insert({
        predmet_id: null,
        tip_dokumenta: SLUZBENICI_DOC_TYPE,
        storage_url: 'system://sluzbenici',
        raw_text: jsonStr,
      });
    }
  } catch (err) {
    console.warn('Upozorenje pri spremanju službenika u Supabase:', err);
  }

  revalidatePath('/');
  revalidatePath('/arhiva');
  revalidatePath('/izvjestaji');
  return { success: true, sluzbenici: normalized };
}

async function upsertPredmetMeta(predmetId: string, patch: Partial<PredmetExtendedMeta>) {
  const { data: existing } = await db
    .from('dokumenti')
    .select('id, storage_url')
    .eq('predmet_id', predmetId)
    .eq('tip_dokumenta', META_DOC_TYPE)
    .maybeSingle();

  const current = existing ? decodePredmetMetaUrl(existing.storage_url) : {};
  const merged: PredmetExtendedMeta = { ...current, ...patch };
  const encodedUrl = encodePredmetMetaUrl(merged);

  if (existing) {
    await db.from('dokumenti').update({ storage_url: encodedUrl }).eq('id', existing.id);
  } else {
    await db.from('dokumenti').insert({
      predmet_id: predmetId,
      tip_dokumenta: META_DOC_TYPE,
      storage_url: encodedUrl,
      raw_text: '',
    });
  }
}

const EXTRACT_SCAN_SYSTEM_PROMPT = `Ti si stručni pravni asistent za pisarnicu i drugostupanjski upravni postupak u Ministarstvu (Republika Hrvatska).
Iz priloženog dokumenta (koji može biti **košuljica spisa s pisarničkom naljepnicom i rukopisnim bilješkama**, popratni dopis Hrvatskih voda kojim se dostavlja spis povodom žalbe, sama žalba ili prvostupanjsko rješenje) izvuci metapodatke za otvaranje novog drugostupanjskog predmeta i vrati ISKLJUČIVO valjani JSON:
{
  "klasa": "npr. UP/II-325-08/... ili UP/I-325-08/...",
  "stranka": "puno ime i prezime fizičke osobe ili puni naziv pravne osobe (žalitelja / stranke)",
  "datumZaprimanja": "YYYY-MM-DD",
  "izvorDatuma": "prijamni štambilj" | "pisarnička naljepnica" | "datum dokumenta" | "",
  "datumPredajeZalbe": "YYYY-MM-DD ili ''",
  "izvorDatumaZalbe": "prijamni štambilj I. stupnja" | "preporučena pošta" | "popratni dopis I. stupnja" | "izravno Ministarstvo" | "",
  "podrucje": "NUV" | "VD" | "NZZV" | "NKV" | "KONCESIJA" | "ZJVD" | "VPU" | "VPD" | "VPP" | "OBUSTAVA_PGP" | "POTVRDE_NIG" | "POTVRDE_VG" | "OVRHA" | "TROSKOVI" | "OBNOVA" | "PONISTAVANJE" | "NISTAVOST" | "PRIGOVOR" | "ODUSTANAK" | "NENADLEZNOST" | "POVRACAJ" | "ISPRAVAK" | "POTVRDE_PI" | "OBAVIJEST_ROK" | "NEUPRAVNO" | "Ostalo",
  "vrstaDokumenta": "Košuljica spisa" | "Popratni dopis I. stupnja" | "Žalba" | "Prvostupanjsko rješenje" | "Dostavnica" | "Kompletni spis",
  "izravnoMinistarstvu": true | false,
  "tijeloPrvogStupnja": "npr. Hrvatske vode, VGI... ili ''",
  "rukopisnaNapomena": "doslovni prijepis svih rukom pisanih bilješki/napomena na košuljici ili dokumentu (ako ih nema, prazno '')",
  "napomena": "cjeloviti tekst rukopisne napomene ako postoji, inače kratki opis predmeta"
}

PREPOZNAVANJE KOŠULJICE SPISA ("vrstaDokumenta": "Košuljica spisa"):
- Ako je na slici/PDF-u omotnica ili naslovnica spisa (**košuljica spisa**) s otisnutom pisarničkom/bar-kod naljepnicom (npr. naziv tijela, KLASA, datum otvaranja/primitka, stranka/predmet) i/ili rukom pisanim bilješkama savjetnika/voditelja po koricama, postavi "vrstaDokumenta": "Košuljica spisa".

STROGA PRAVILA ZA DATUM ZAPRIMANJA U MINISTARSTVU ("datumZaprimanja"):
1. PRVO I NAJVAŽNIJE: Pažljivo vizualno pregledaj cijelu stranicu i potraži PRIJAMNI ŠTAMBILJ / PEČAT ZAPRIMANJA Ministarstva ili PISARNIČKU NALJEPNICU na košuljici (s oznakama "REPUBLIKA HRVATSKA", "MINISTARSTVO...", "Primljeno", "Zaprimljeno", "Datum", bar-kod naljepnica s datumom).
2. Ako se na dokumentu nalaze dva prijamna datuma (npr. raniji štambilj Hrvatskih voda i noviji štambilj/naljepnica Ministarstva), za "datumZaprimanja" OBAVEZNO uzmi datum Ministarstva (odnosno noviji datum primitka u Ministarstvu).
3. Pretvori pročitani datum u ISO format "YYYY-MM-DD" (npr. "14. 02. 2025." ili "14.II.2025." -> "2025-02-14") i postavi "izvorDatuma": "pisarnička naljepnica" (ako je s naljepnice košuljice) ili "prijamni štambilj".
4. Tek ako na dokumentu uopće NEMA ni prijamnog štambilja ni pisarničke naljepnice, uzmi datum iz zaglavlja samog akta u formatu "YYYY-MM-DD" i postavi "izvorDatuma": "datum dokumenta".
5. Nikada ne izmišljaj današnji datum ako nije napisan na dokumentu. Ako nijedan datum nije čitljiv, vrati "".

STROGA PRAVILA ZA DATUM PREDAJE ŽALBE ("datumPredajeZalbe" — POČETAK ZUP ROKA 60 DANA PO ČL. 121. ZUP-a):
1. "datumPredajeZalbe" je datum KADA JE ŽALITELJ PREDAO ŽALBU (prvostupanjskom tijelu npr. Hrvatskim vodama, pošti preporučeno ili izravno Ministarstvu), a NE datum kada je Ministarstvo naknadno zaprimilo spis od I. stupnja!
2. Na KOŠULJICI SPISA u pravilu piše samo datum kad je Ministarstvo zaprimilo spis ("datumZaprimanja") — zato za košuljicu obavezno postavi "datumPredajeZalbe": "" i "izvorDatumaZalbe": "", OSIM ako je na samoj košuljici rukom ili štambiljem izričito upisano kad je žalba predana.
3. Ako dokument JEST sama žalba ili popratni dopis I. stupnja i sadrži prijamni štambilj I. stupnja (Hrvatskih voda), datum predaje pošti ili rečenicu "žalba je zaprimljena/predana dana ...", upiši taj datum u "datumPredajeZalbe" i postavi "izvorDatumaZalbe".

STROGA PRAVILA ZA KLASU ("klasa"):
- Ako je na pisarničkoj naljepnici košuljice ili u prijamnom štambilju Ministarstva upisana KLASA (npr. UP/II-...), prednost daj toj KLASI.
- Inače uzmi KLASU predmeta navedenu na dopisu/rješenju/košuljici (ako postoje i UP/II i UP/I, prednost daj UP/II, a ako postoji samo UP/I ili osnovna klasifikacijska oznaka, uzmi nju).
- NE izvlači URBROJ prvostupanjskog tijela (Hrvatskih voda) jer URBROJ Ministarstvo generira tek po izradi drugostupanjskog akta.

STROGA PRAVILA ZA RUKOPISNE NAPOMENE I ZABILJEŠKE NA KOŠULJICI ("rukopisnaNapomena" i "napomena"):
1. Vrlo pažljivo pročitaj SVE ZABILJEŠKE na košuljici ili rubovima dokumenta — bilo da su pisane rukom (kemijska olovka, flomaster, grafitna olovka, potcrtano/zaokruženo), zalijepljene kao papirić/napomena ili upisane kao naknadna PDF tekstualna bilješka/komentar! Korisnik često upisuje ključne pravne zabilješke kao što su "zastara", "NKD", "sporno činjenično stanje", "nepravodobna", "čl. ...", "dopuna spisa", "poništiti", "odbiti", "šutnja", "žurno", datumi itd.
2. U "rukopisnaNapomena" vjerno i doslovno prepiši SVE korisnikove zabilješke/rukopisne bilješke bez izostavljanja i bez umjetnog skraćivanja (više bilješki spoji točka-zarezom ili zarezom). Nemoj u "rukopisnaNapomena" prepisivati standardni tiskani tekst pisarničke bar-kod naljepnice (npr. naziv Ministarstva, sam broj KLASE ili tiskanu zaglavnu rubriku). Ako korisnikovih zabilješki/rukopisa nema, vrati "".
3. U "napomena":
   - Ako postoji "rukopisnaNapomena", obavezno uvrsti njezin puni sadržaj (ne reži važne pojmove na 95 znakova).
   - Ako je dokument "Košuljica spisa" i NEMA nikakvih korisnikovih zabilješki ni rukopisa ("rukopisnaNapomena": ""), za "napomena" OBAVEZNO vrati "".
   - Za ostale dokumente (popratni dopis, žalba, rješenje) kada nema rukopisa, daj sažeti opis predmeta u 1 rečenici.

PRAVILA ZA PODRUČJE ("podrucje" — koristi TOČNO jednu od sljedećih šifri):
- Vodne naknade i koncesije (ZFVG):
  * "NUV" — naknada za uređenje voda (NUV)
  * "VD" — vodni doprinos (VD)
  * "NZZV" — naknada za zaštitu voda (NZZV)
  * "NKV" — naknada za korištenje voda (NKV)
  * "KONCESIJA" — naknada za koncesiju / koncesije na vodama
- Vodno dobro, vodopravni akti i potvrde (Zakon o vodama):
  * "ZJVD" — zakup javnog vodnog dobra (JVD)
  * "VPU" — vodopravni uvjeti
  * "VPD" — vodopravna dozvola
  * "VPP" — vodopravna potvrda (NE koristiti za obustavu postupka izdavanja potvrde glavnog projekta — za to koristi "OBUSTAVA_PGP")
  * "OBUSTAVA_PGP" — žalba na rješenje o obustavi postupka izdavanja potvrde glavnog projekta (npr. isporučitelj vodnih usluga / Vodovod i kanalizacija / javnopravno tijelo)
  * "POTVRDE_NIG" — potvrde za nezakonito izgrađene građevine (ozakonjenje)
  * "POTVRDE_VG" — potvrde za vodne građevine
- Posebni ZUP postupci, izvanredni pravni lijekovi i ovrha:
  * "OVRHA" — rješenje o ovrsi / upravna ovrha
  * "TROSKOVI" — troškovi postupka
  * "OBNOVA" — obnova postupka
  * "PONISTAVANJE" — poništavanje i ukidanje rješenja (čl. 129.–132. ZUP)
  * "NISTAVOST" — oglašavanje rješenja ništavim
  * "PRIGOVOR" — rješenje po prigovoru
  * "ODUSTANAK" — odustanak od zahtjeva / obustava zbog odustanka
  * "NENADLEZNOST" — nenadležnost / ustupanje nadležnom tijelu
  * "POVRACAJ" — povraćaj u prijašnje stanje
  * "ISPRAVAK" — otklanjanje pogrešaka u rješenju (čl. 104. ZUP)
  * "POTVRDE_PI" — potvrda o pravomoćnosti i izvršnosti
  * "OBAVIJEST_ROK" — obavijest o razlozima nedonošenja rješenja
- Neupravno i ostalo:
  * "NEUPRAVNO" — neupravni predmeti (pravno mišljenje, naputak, očitovanje, predstavka)
  * "Ostalo" — samo ako se iz dokumenta nikako ne može odrediti nijedno od gornjih područja (npr. prazna košuljica bez naznake materije; kratice poput "NKD" sačuvaj u "rukopisnaNapomena" i "napomena").

PRAVILA ZA ŽALBE POSLANE IZRAVNO MINISTARSTVU ("izravnoMinistarstvu" i "tijeloPrvogStupnja"):
- Postavi "izravnoMinistarstvu": true ako je iz dokumenta ili rukopisne bilješke na košuljici vidljivo da je žalba poslana/predana IZRAVNO Ministarstvu te je treba proslijediti prvostupanjskom tijelu na nadležni postupak (npr. rukopisna bilješka "na nadležni postupak", "nadležno postupanje", "čl. 110.", "izravno", "poslati HV", ili žalba naslovljena izravno na Ministarstvo bez popratnog dopisa I. stupnja); inače false.
- Ako je iz dokumenta vidljiv naziv prvostupanjskog tijela (npr. "Hrvatske vode", "Hrvatske vode, VGI ...", "Grad Zagreb"), upiši ga u "tijeloPrvogStupnja", inače "".`;

function resolveScanMediaType(fileName: string, providedMime?: string): string {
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

/**
 * Pametno čitanje skena pri otvaranju novog predmeta:
 * Vizualno (multimodalno) pregledava PDF/sliku kako bi pročitao datum s PRIJAMNOG ŠTAMBILJA,
 * KLASU, Stranku, Područje i kratku napomenu (bez URBROJ-a prvostupanjskog tijela).
 */
export async function extractCaseInfoFromScan(formData: FormData) {
  const file = formData.get('file') as File | null;
  if (!file || file.size === 0) {
    return { error: 'Odaberite skenirani dokument ili PDF.' };
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const isVisualDoc =
      ['pdf', 'jpg', 'jpeg', 'png', 'webp'].includes(ext) ||
      (file.type || '').startsWith('image/') ||
      file.type === 'application/pdf';

    let jsonRaw = '';

    if (isVisualDoc) {
      // Za PDF i slike šaljemo datoteku izravno multimodalnom Gemini modelu kako bi
      // vizualno vidio prijamni štambilj (pečat zaprimanja), rukopisne datume i zaglavlje!
      const mediaType = resolveScanMediaType(file.name, file.type);
      const { text } = await generateText({
        model: google('gemini-3.8-flash'),
        system: EXTRACT_SCAN_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Analiziraj ovaj dokument (${file.name}), posebno potraži prijamni štambilj / pisarničku naljepnicu za točan datum primitka te SVE rukopisne ili naknadno dodane zabilješke na košuljici spisa ili rubovima dokumenta, te izvuci traženi JSON:`,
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
      jsonRaw = text;
    } else {
      // Za Word (.doc / .docx) i tekstualne datoteke čitamo tekstualni sadržaj
      const { rawText } = await parseFileBufferWithOcrFallback(buffer, file.name, file.type);
      if (!rawText || rawText.length < 20) {
        return { error: 'Iz dokumenta nije bilo moguće pročitati tekst.' };
      }

      const { text } = await generateText({
        model: google('gemini-3.8-flash'),
        system: EXTRACT_SCAN_SYSTEM_PROMPT,
        prompt: rawText.slice(0, 14000),
      });
      jsonRaw = text;
    }

    const cleanedRaw = jsonRaw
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

    const parsed = JSON.parse(cleaned);
    const datumZaprimanja = normalizeDateToIso(parsed.datumZaprimanja);
    const datumPredajeZalbe = normalizeDateToIso(parsed.datumPredajeZalbe);
    const rukopisnaNapomena = (parsed.rukopisnaNapomena || '').trim();
    const baseNapomena = (parsed.napomena || '').trim();
    const detectedVrsta = (parsed.vrstaDokumenta || guessDocRoleFromFilename(file.name) || '').trim();
    const combinedNapomena =
      rukopisnaNapomena && !baseNapomena.toLowerCase().includes(rukopisnaNapomena.toLowerCase())
        ? baseNapomena && !detectedVrsta.toLowerCase().includes('košulj')
          ? `${rukopisnaNapomena} — ${baseNapomena}`
          : rukopisnaNapomena
        : baseNapomena || rukopisnaNapomena;

    return {
      success: true,
      extracted: {
        klasa: (parsed.klasa || '').trim(),
        stranka: (parsed.stranka || '').trim(),
        datumZaprimanja,
        izvorDatuma: (parsed.izvorDatuma || '').trim(),
        datumPredajeZalbe,
        izvorDatumaZalbe: datumPredajeZalbe ? (parsed.izvorDatumaZalbe || '').trim() : '',
        podrucje: normalizePodrucjeValue(parsed.podrucje),
        vrstaDokumenta: detectedVrsta,
        izravnoMinistarstvu: Boolean(parsed.izravnoMinistarstvu),
        tijeloPrvogStupnja: (parsed.tijeloPrvogStupnja || '').trim(),
        rukopisnaNapomena,
        opisPredmeta: detectedVrsta.toLowerCase().includes('košulj') ? '' : baseNapomena,
        napomena: combinedNapomena,
      },
    };
  } catch (err: any) {
    console.error('extractCaseInfoFromScan Error:', err);
    return {
      error:
        err.message || 'Nije uspjelo automatsko čitanje podataka iz skena. Podatke možete unijeti ručno.',
    };
  }
}

export async function createPredmet(formData: FormData) {
  const klasa = (formData.get('klasa') as string)?.trim();
  const urbroj = ((formData.get('urbroj') as string) || '').trim();
  const stranka = (formData.get('stranka') as string)?.trim();
  const datum = (formData.get('datum_primitka') as string)?.trim();
  const datumPredajeZalbe = ((formData.get('datum_predaje_zalbe') as string) || '').trim();
  const datumPredajeZalbeIzvor = ((formData.get('datum_predaje_zalbe_izvor') as string) || '').trim();
  const podrucje = ((formData.get('podrucje') as string) || 'NUV') as PredmetPodrucje;
  const napomena = ((formData.get('napomena') as string) || '').trim();
  const sluzbenik_id = ((formData.get('sluzbenik_id') as string) || '').trim();
  const sluzbenik_ime = ((formData.get('sluzbenik_ime') as string) || '').trim();
  const interni_rok = ((formData.get('interni_rok') as string) || '').trim();
  const uputa_voditelja = ((formData.get('uputa_voditelja') as string) || '').trim();
  const nadlezniStatusRaw = ((formData.get('nadlezni_postupak_status') as string) || '').trim();
  const nadlezniStatus: NadlezniPostupakStatus =
    nadlezniStatusRaw === 'potrebno_poslati' ||
    nadlezniStatusRaw === 'poslano' ||
    nadlezniStatusRaw === 'vraceno'
      ? nadlezniStatusRaw
      : '';
  const nadlezniTijelo = ((formData.get('nadlezni_postupak_tijelo') as string) || '').trim();
  const nadlezniDatumSlanja = normalizeDateToIso(
    (formData.get('nadlezni_postupak_datum_slanja') as string) || ''
  );
  const nadlezniNapomena = ((formData.get('nadlezni_postupak_napomena') as string) || '').trim();

  if (!klasa || !stranka || !datum) {
    return { error: 'KLASA, Stranka i Datum zaprimanja su obavezni.' };
  }

  try {
    const { data, error } = await db
      .from('predmeti')
      .insert({
        klasa,
        urbroj,
        stranka,
        datum_zaprimanja: datum,
        status: 'aktivan',
      })
      .select()
      .single();

    if (error || !data) {
      console.error('Greška pri unosu predmeta:', error);
      return { error: `Greška u bazi: ${error?.message || 'Nepoznata greška'}` };
    }

    const today = new Date().toISOString().split('T')[0];

    await upsertPredmetMeta(data.id, {
      podrucje,
      faza:
        nadlezniStatus === 'poslano'
          ? 'Čeka dopunu'
          : sluzbenik_ime
          ? 'U radu'
          : 'Novo',
      napomena,
      ...(datumPredajeZalbe
        ? {
            datum_predaje_zalbe: datumPredajeZalbe,
            datum_predaje_zalbe_izvor: datumPredajeZalbeIzvor || 'ručno',
          }
        : {}),
      ...(nadlezniStatus
        ? {
            nadlezni_postupak_status: nadlezniStatus,
            nadlezni_postupak_tijelo: nadlezniTijelo,
            nadlezni_postupak_datum_slanja:
              nadlezniStatus === 'poslano' ? nadlezniDatumSlanja || today : '',
            nadlezni_postupak_napomena: nadlezniNapomena,
          }
        : {}),
      ...(sluzbenik_id ? { sluzbenik_id } : {}),
      ...(sluzbenik_ime ? { sluzbenik_ime, datum_dodjele: today } : {}),
      ...(interni_rok ? { interni_rok } : {}),
      ...(uputa_voditelja ? { uputa_voditelja } : {}),
    });

    // Podrška za jedan ili više inicijalnih dokumenata ako su poslani u istom pozivu
    const multiFiles = formData.getAll('initialFiles').filter((f): f is File => f instanceof File && f.size > 0);
    const multiDocTypes = formData.getAll('initialDocTypes').map((t) => String(t));

    const singleFile = formData.get('initialFile') as File | null;
    const singleDocType = (formData.get('initialDocType') as string) || '';

    const filesToUpload: Array<{ file: File; docType: string }> =
      multiFiles.length > 0
        ? multiFiles.map((file, idx) => ({
            file,
            docType: multiDocTypes[idx] || guessDocRoleFromFilename(file.name),
          }))
        : singleFile && singleFile.size > 0
        ? [
            {
              file: singleFile,
              docType: singleDocType || guessDocRoleFromFilename(singleFile.name),
            },
          ]
        : [];

    const warnings: string[] = [];
    for (const item of filesToUpload) {
      const docForm = new FormData();
      docForm.append('file', item.file);
      docForm.append('predmetId', data.id);
      docForm.append('tipDokumenta', item.docType);
      const uploadRes = await uploadAndParseDocument(docForm);
      if (uploadRes.error) {
        warnings.push(`${item.file.name}: ${uploadRes.error}`);
      }
    }

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    return {
      success: true,
      data,
      docUploadWarning: warnings.length > 0 ? warnings.join(' | ') : null,
    };
  } catch (err: any) {
    console.error('Server Action Error (createPredmet):', err);
    return { error: err.message || 'Neočekivana greška na poslužitelju.' };
  }
}

export async function updatePredmet(
  id: string,
  payload: {
    klasa: string;
    urbroj: string;
    stranka: string;
    datum_zaprimanja: string;
    datum_predaje_zalbe?: string;
    datum_predaje_zalbe_izvor?: string;
    podrucje: PredmetPodrucje;
    faza?: PredmetFaza;
    ishod?: PredmetIshod;
    napomena?: string;
    sluzbenik_id?: string;
    sluzbenik_ime?: string;
    datum_dodjele?: string;
    interni_rok?: string;
    uputa_voditelja?: string;
    nadlezni_postupak_status?: NadlezniPostupakStatus;
    nadlezni_postupak_tijelo?: string;
    nadlezni_postupak_datum_slanja?: string;
    nadlezni_postupak_datum_povratka?: string;
    nadlezni_postupak_napomena?: string;
  }
) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  if (!payload.klasa?.trim() || !payload.stranka?.trim()) {
    return { error: 'KLASA i Stranka ne smiju biti prazni.' };
  }

  try {
    const { error } = await db
      .from('predmeti')
      .update({
        klasa: payload.klasa.trim(),
        urbroj: (payload.urbroj || '').trim(),
        stranka: payload.stranka.trim(),
        datum_zaprimanja: payload.datum_zaprimanja,
      })
      .eq('id', id);

    if (error) {
      return { error: `Greška pri ažuriranju predmeta: ${error.message}` };
    }

    await upsertPredmetMeta(id, {
      podrucje: payload.podrucje,
      ...(payload.faza ? { faza: payload.faza } : {}),
      ...(payload.ishod ? { ishod: payload.ishod } : {}),
      napomena: (payload.napomena || '').trim(),
      ...(payload.datum_predaje_zalbe !== undefined
        ? {
            datum_predaje_zalbe: payload.datum_predaje_zalbe.trim(),
            datum_predaje_zalbe_izvor: payload.datum_predaje_zalbe.trim()
              ? payload.datum_predaje_zalbe_izvor || 'ručno'
              : '',
          }
        : {}),
      ...(payload.sluzbenik_id !== undefined ? { sluzbenik_id: payload.sluzbenik_id } : {}),
      ...(payload.sluzbenik_ime !== undefined ? { sluzbenik_ime: payload.sluzbenik_ime } : {}),
      ...(payload.datum_dodjele !== undefined ? { datum_dodjele: payload.datum_dodjele } : {}),
      ...(payload.interni_rok !== undefined ? { interni_rok: payload.interni_rok } : {}),
      ...(payload.uputa_voditelja !== undefined
        ? { uputa_voditelja: payload.uputa_voditelja.trim() }
        : {}),
      ...(payload.nadlezni_postupak_status !== undefined
        ? { nadlezni_postupak_status: payload.nadlezni_postupak_status }
        : {}),
      ...(payload.nadlezni_postupak_tijelo !== undefined
        ? { nadlezni_postupak_tijelo: payload.nadlezni_postupak_tijelo.trim() }
        : {}),
      ...(payload.nadlezni_postupak_datum_slanja !== undefined
        ? {
            nadlezni_postupak_datum_slanja:
              normalizeDateToIso(payload.nadlezni_postupak_datum_slanja) ||
              payload.nadlezni_postupak_datum_slanja.trim(),
          }
        : {}),
      ...(payload.nadlezni_postupak_datum_povratka !== undefined
        ? {
            nadlezni_postupak_datum_povratka:
              normalizeDateToIso(payload.nadlezni_postupak_datum_povratka) ||
              payload.nadlezni_postupak_datum_povratka.trim(),
          }
        : {}),
      ...(payload.nadlezni_postupak_napomena !== undefined
        ? { nadlezni_postupak_napomena: payload.nadlezni_postupak_napomena.trim() }
        : {}),
    });

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    revalidatePath(`/predmeti/${id}`);
    return { success: true };
  } catch (err: any) {
    return { error: err.message || 'Greška pri spremanju izmjena predmeta.' };
  }
}

/**
 * Brzi upis ili ažuriranje datuma kada je žalitelj predao žalbu (početak zakonskog roka 60 dana po čl. 121. ZUP-a).
 */
export async function updateDatumPredajeZalbeAction(
  id: string,
  datumPredajeZalbe: string,
  izvor = 'ručno'
) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  const cleanedDate = normalizeDateToIso(datumPredajeZalbe) || datumPredajeZalbe.trim();
  try {
    await upsertPredmetMeta(id, {
      datum_predaje_zalbe: cleanedDate,
      datum_predaje_zalbe_izvor: cleanedDate ? izvor : '',
    });

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    revalidatePath(`/predmeti/${id}`);
    return { success: true, datum_predaje_zalbe: cleanedDate };
  } catch (err: unknown) {
    return {
      error:
        err instanceof Error
          ? err.message
          : 'Greška pri spremanju datuma predaje žalbe.',
    };
  }
}

/**
 * Evidentira i ažurira status slanja izravno podnesene žalbe tijelu prvog stupnja na nadležni postupak (čl. 110. st. 1. ZUP-a).
 */
export async function updateNadlezniPostupakAction(
  id: string,
  payload: {
    status: NadlezniPostupakStatus;
    tijelo?: string;
    datum_slanja?: string;
    datum_povratka?: string;
    napomena?: string;
  }
): Promise<{ success?: boolean; error?: string }> {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  try {
    const today = new Date().toISOString().split('T')[0];
    const { data: existing } = await db
      .from('dokumenti')
      .select('storage_url')
      .eq('predmet_id', id)
      .eq('tip_dokumenta', META_DOC_TYPE)
      .maybeSingle();

    const current = existing ? decodePredmetMetaUrl(existing.storage_url) : {};
    const status = payload.status;
    const cleanedSlanje =
      normalizeDateToIso(payload.datum_slanja) || (payload.datum_slanja || '').trim();
    const cleanedPovratak =
      normalizeDateToIso(payload.datum_povratka) || (payload.datum_povratka || '').trim();

    const patch: Partial<PredmetExtendedMeta> = {
      nadlezni_postupak_status: status,
      nadlezni_postupak_tijelo:
        status === '' ? '' : (payload.tijelo ?? current.nadlezni_postupak_tijelo ?? '').trim(),
      nadlezni_postupak_napomena:
        status === ''
          ? ''
          : (payload.napomena ?? current.nadlezni_postupak_napomena ?? '').trim(),
    };

    if (status === '') {
      patch.nadlezni_postupak_datum_slanja = '';
      patch.nadlezni_postupak_datum_povratka = '';
    } else if (status === 'potrebno_poslati') {
      patch.nadlezni_postupak_datum_slanja = '';
      patch.nadlezni_postupak_datum_povratka = '';
    } else if (status === 'poslano') {
      patch.nadlezni_postupak_datum_slanja =
        cleanedSlanje || current.nadlezni_postupak_datum_slanja || today;
      patch.nadlezni_postupak_datum_povratka = '';
      if (!current.faza || current.faza === 'Novo' || current.faza === 'U radu') {
        patch.faza = 'Čeka dopunu';
      }
    } else if (status === 'vraceno') {
      patch.nadlezni_postupak_datum_slanja =
        cleanedSlanje || current.nadlezni_postupak_datum_slanja || '';
      patch.nadlezni_postupak_datum_povratka = cleanedPovratak || today;
      patch.faza = 'U radu';
    }

    await upsertPredmetMeta(id, patch);

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    revalidatePath(`/predmeti/${id}`);
    return { success: true };
  } catch (err: unknown) {
    return {
      error:
        err instanceof Error
          ? err.message
          : 'Greška pri spremanju statusa nadležnog postupka.',
    };
  }
}

/**
 * Delegiranje predmeta u rad službeniku uz opcionalni interni rok i uputu voditelja.
 */
export async function assignPredmetSluzbenikAction(
  id: string,
  payload: {
    sluzbenik_id: string;
    sluzbenik_ime: string;
    datum_dodjele?: string;
    interni_rok?: string;
    uputa_voditelja?: string;
  }
) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  try {
    const today = new Date().toISOString().split('T')[0];
    const { data: existing } = await db
      .from('dokumenti')
      .select('storage_url')
      .eq('predmet_id', id)
      .eq('tip_dokumenta', META_DOC_TYPE)
      .maybeSingle();

    const current = existing ? decodePredmetMetaUrl(existing.storage_url) : {};
    const autoSetURadu =
      payload.sluzbenik_ime && (!current.faza || current.faza === 'Novo')
        ? { faza: 'U radu' as PredmetFaza }
        : {};

    await upsertPredmetMeta(id, {
      sluzbenik_id: payload.sluzbenik_id,
      sluzbenik_ime: payload.sluzbenik_ime,
      datum_dodjele:
        payload.datum_dodjele !== undefined
          ? payload.datum_dodjele
          : payload.sluzbenik_ime
          ? current.datum_dodjele || today
          : '',
      ...(payload.interni_rok !== undefined ? { interni_rok: payload.interni_rok } : {}),
      ...(payload.uputa_voditelja !== undefined
        ? { uputa_voditelja: payload.uputa_voditelja.trim() }
        : {}),
      ...autoSetURadu,
    });

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    revalidatePath(`/predmeti/${id}`);
    return { success: true };
  } catch (err: any) {
    return { error: err.message || 'Greška pri delegiranju predmeta službeniku.' };
  }
}

/**
 * Evidentira novi paraf (ili vraćanje nacrta na doradu) na aktivnom predmetu.
 */
export async function addPredmetParafAction(
  id: string,
  parafInput: Omit<ParafZapis, 'id'>,
  novaFaza?: PredmetFaza
) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  try {
    const { data: existing } = await db
      .from('dokumenti')
      .select('storage_url')
      .eq('predmet_id', id)
      .eq('tip_dokumenta', META_DOC_TYPE)
      .maybeSingle();

    const current = existing ? decodePredmetMetaUrl(existing.storage_url) : {};
    const currentParafi = Array.isArray(current.parafi) ? current.parafi : [];

    const newParaf: ParafZapis = {
      id: `pf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      datum: parafInput.datum || new Date().toISOString().split('T')[0],
      vrsta_akta: parafInput.vrsta_akta,
      status: parafInput.status,
      sluzbenik_ime: (parafInput.sluzbenik_ime || current.sluzbenik_ime || '').trim(),
      napomena: (parafInput.napomena || '').trim(),
    };

    const updatedParafi = [newParaf, ...currentParafi];
    const patch: Partial<PredmetExtendedMeta> = {
      parafi: updatedParafi,
    };

    if (novaFaza) {
      patch.faza = novaFaza;
      if (novaFaza === 'Na potpisu') {
        patch.datum_slanja_na_potpis = newParaf.datum;
      }
    }

    await upsertPredmetMeta(id, patch);

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    revalidatePath(`/predmeti/${id}`);
    return { success: true, paraf: newParaf, parafi: updatedParafi };
  } catch (err: any) {
    return { error: err.message || 'Greška pri evidentiranju parafa.' };
  }
}

/**
 * Briše zapis o parafu iz predmeta.
 */
export async function deletePredmetParafAction(id: string, parafId: string) {
  if (!id || !parafId) return { error: 'Nedostaju podaci za brisanje parafa.' };
  try {
    const { data: existing } = await db
      .from('dokumenti')
      .select('storage_url')
      .eq('predmet_id', id)
      .eq('tip_dokumenta', META_DOC_TYPE)
      .maybeSingle();

    const current = existing ? decodePredmetMetaUrl(existing.storage_url) : {};
    const currentParafi = Array.isArray(current.parafi) ? current.parafi : [];
    const updatedParafi = currentParafi.filter((p) => p.id !== parafId);

    await upsertPredmetMeta(id, { parafi: updatedParafi });

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/izvjestaji');
    revalidatePath(`/predmeti/${id}`);
    return { success: true, parafi: updatedParafi };
  } catch (err: any) {
    return { error: err.message || 'Greška pri brisanju zapisa parafa.' };
  }
}

export async function updatePredmetFaza(id: string, faza: PredmetFaza) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  try {
    await upsertPredmetMeta(id, { faza });
    revalidatePath('/');
    revalidatePath(`/predmeti/${id}`);
    return { success: true };
  } catch (err: any) {
    return { error: err.message || 'Greška pri promjeni faze predmeta.' };
  }
}

/**
 * Vođeni tijek akta: Šalje nacrt na potpis i bilježi datum slanja na potpis
 */
export async function sendPredmetToSigning(id: string) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  try {
    const today = new Date().toISOString().split('T')[0];
    await upsertPredmetMeta(id, {
      faza: 'Na potpisu',
      datum_slanja_na_potpis: today,
    });
    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath(`/predmeti/${id}`);
    return { success: true };
  } catch (err: any) {
    return { error: err.message || 'Greška pri slanju predmeta na potpis.' };
  }
}

/**
 * Vođeni tijek akta: Vraća predmet iz potpisa u doradu/rad
 */
export async function returnPredmetToWork(id: string) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  try {
    await upsertPredmetMeta(id, {
      faza: 'U radu',
    });
    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath(`/predmeti/${id}`);
    return { success: true };
  } catch (err: any) {
    return { error: err.message || 'Greška pri vraćanju predmeta u rad.' };
  }
}

/**
 * Vođeni tijek akta: Pametno rješavanje i arhiviranje
 * Arhivira spis, postavlja ishod i datum rješavanja te opcionalno
 * u istom koraku GDPR anonimizira i uvrštava drugostupanjsko rješenje u Bazu prakse.
 */
export async function smartCompleteAndArchivePredmet(
  id: string,
  payload: {
    ishod: PredmetIshod;
    datum_rjesavanja: string;
    napomena?: string;
    publishDocId?: string;
  }
) {
  if (!id) return { error: 'ID predmeta je obavezan.' };
  try {
    // 1. Ažuriraj status predmeta u 'arhiviran'
    const { data, error } = await db
      .from('predmeti')
      .update({ status: 'arhiviran' })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23514') {
        return {
          error:
            'Baza podataka ima staro ograničenje statusa. Pokrenite SQL skriptu "02_arhiviranje_predmeta.sql".',
        };
      }
      return { error: `Greška pri arhiviranju: ${error.message}` };
    }

    let praksaPublished = false;
    let praksaWarning: string | null = null;

    // 2. Ako je odabrano slanje u Bazu prakse
    if (payload.publishDocId) {
      try {
        const { data: metaDoc } = await db
          .from('dokumenti')
          .select('storage_url')
          .eq('predmet_id', id)
          .eq('tip_dokumenta', META_DOC_TYPE)
          .maybeSingle();
        const currentMeta = metaDoc ? decodePredmetMetaUrl(metaDoc.storage_url) : {};
        const podrucje = currentMeta.podrucje || 'NUV';

        const previewRes = await previewAnonymizedForPraksa({
          predmetId: id,
          docId: payload.publishDocId,
          podrucje,
          ishod: payload.ishod,
          godina: (payload.datum_rjesavanja || new Date().toISOString()).split('-')[0],
        });

        if (previewRes.success && previewRes.proposedTitle && previewRes.anonymizedText) {
          const pubRes = await confirmPublishToPraksa({
            predmetId: id,
            nazivDatoteke: previewRes.proposedTitle,
            anonymizedText: previewRes.anonymizedText,
          });
          if (pubRes.success) {
            praksaPublished = true;
          } else {
            praksaWarning = pubRes.error || 'Nije uspjelo spremanje u Bazu prakse.';
          }
        } else {
          praksaWarning = previewRes.error || 'Nije uspjela automatska anonimizacija.';
        }
      } catch (pErr: any) {
        console.warn('Upozorenje pri automatskoj objavi u praksu:', pErr);
        praksaWarning = pErr.message || 'Greška pri objavi u praksu.';
      }
    }

    // 3. Ažuriraj metapodatke predmeta
    await upsertPredmetMeta(id, {
      ishod: payload.ishod,
      datum_rjesavanja: payload.datum_rjesavanja || new Date().toISOString().split('T')[0],
      ...(payload.napomena !== undefined ? { napomena: payload.napomena.trim() } : {}),
      ...(praksaPublished ? { poslano_u_praksu: true } : {}),
    });

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath('/baza-prakse');
    revalidatePath(`/predmeti/${id}`);

    return {
      success: true,
      data,
      praksaPublished,
      praksaWarning,
    };
  } catch (err: any) {
    console.error('smartCompleteAndArchivePredmet Error:', err);
    return { error: err.message || 'Greška pri dovršetku i arhiviranju predmeta.' };
  }
}

export async function archivePredmet(
  id: string,
  archiveMeta?: {
    ishod?: PredmetIshod;
    napomena?: string;
    datum_rjesavanja?: string;
  }
) {
  if (!id) {
    return { error: 'ID predmeta je obavezan.' };
  }

  try {
    const { data, error } = await db
      .from('predmeti')
      .update({ status: 'arhiviran' })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Greška pri arhiviranju predmeta:', error);
      if (error.code === '23514') {
        return {
          error:
            'Baza podataka još ima staro ograničenje statusa. Pokrenite SQL skriptu "02_arhiviranje_predmeta.sql" u Supabase SQL Editoru.',
        };
      }
      return { error: `Greška pri arhiviranju: ${error.message}` };
    }

    await upsertPredmetMeta(id, {
      ishod: archiveMeta?.ishod || 'Odbijena žalba',
      datum_rjesavanja:
        archiveMeta?.datum_rjesavanja || new Date().toISOString().split('T')[0],
      ...(archiveMeta?.napomena !== undefined ? { napomena: archiveMeta.napomena.trim() } : {}),
    });

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath(`/predmeti/${id}`);
    return { success: true, data };
  } catch (err: any) {
    console.error('Server Action Error (archivePredmet):', err);
    return { error: err.message || 'Greška pri arhiviranju predmeta.' };
  }
}

export async function unarchivePredmet(id: string) {
  if (!id) {
    return { error: 'ID predmeta je obavezan.' };
  }

  try {
    const { data, error } = await db
      .from('predmeti')
      .update({ status: 'aktivan' })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Greška pri vraćanju predmeta u aktivne:', error);
      return { error: `Greška pri vraćanju predmeta: ${error.message}` };
    }

    await upsertPredmetMeta(id, { faza: 'U radu' });

    revalidatePath('/');
    revalidatePath('/arhiva');
    revalidatePath(`/predmeti/${id}`);
    return { success: true, data };
  } catch (err: any) {
    console.error('Server Action Error (unarchivePredmet):', err);
    return { error: err.message || 'Greška pri vraćanju predmeta.' };
  }
}

export async function deleteMultiplePredmeti(ids: string[]) {
  if (!ids || ids.length === 0) {
    return { error: 'Nije odabran nijedan predmet za brisanje.' };
  }

  try {
    // 1. Dohvati sve dokumente tih predmeta radi čišćenja datoteka iz Supabase Storagea (`spisi`)
    const { data: docs } = await db
      .from('dokumenti')
      .select('storage_url')
      .in('predmet_id', ids);

    const storagePaths: string[] = [];
    for (const d of docs || []) {
      if (d.storage_url && d.storage_url.includes('/spisi/')) {
        const rawPath = d.storage_url.split('/spisi/')[1];
        if (rawPath) {
          storagePaths.push(decodeURIComponent(rawPath.split('?')[0]));
        }
      }
    }

    if (storagePaths.length > 0) {
      const { error: storageErr } = await db.storage.from('spisi').remove(storagePaths);
      if (storageErr) {
        console.warn('Upozorenje pri brisanju datoteka iz spisi pohrane:', storageErr.message);
      }
    }

    // 2. Obriši predmete (ON DELETE CASCADE automatski briše redove u `dokumenti`)
    const { error: deleteErr } = await db.from('predmeti').delete().in('id', ids);

    if (deleteErr) {
      return { error: `Greška pri brisanju predmeta iz baze: ${deleteErr.message}` };
    }

    revalidatePath('/');
    revalidatePath('/arhiva');
    return { success: true, deletedFilesCount: storagePaths.length };
  } catch (err: any) {
    console.error('deleteMultiplePredmeti Error:', err);
    return { error: err.message || 'Neočekivana greška pri brisanju predmeta.' };
  }
}

export async function deletePredmet(id: string) {
  return deleteMultiplePredmeti([id]);
}
