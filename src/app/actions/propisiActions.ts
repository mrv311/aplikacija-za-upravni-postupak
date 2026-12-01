'use server';

import { revalidatePath } from 'next/cache';
import {
  runPropisiCheck,
  readStoredPropisiStatus,
  upsertPropisNnOverride,
  getCheckUrlForPropis,
  PropisiStatusFile,
} from '@/lib/propisi-checker';
import { supabaseServer } from '@/lib/supabase-server';
import { supabase as supabaseClient } from '@/lib/supabase';
import { PROPISI_LIST, PROPISI_MAP, type PropisDef } from '@/lib/propisi-config';
import {
  fetchPropisFromUrl,
  parsePlainTextPropis,
  embedAndSavePropisToDb,
  inferKraticaFromTitle,
  inferTipFromTitle,
  inferPodrucjeFromTitle,
  type ParsedPropisArticle,
} from '@/lib/propisi-importer';
import {
  readCustomPropisi,
  upsertCustomPropis,
  removeCustomPropis,
  removePropisStructure,
} from '@/lib/propisi-custom-store';
import { parseFileBufferWithOcrFallback } from './documentActions';

const db = supabaseServer || supabaseClient;

export interface RefreshPropisiResult {
  success: boolean;
  status?: PropisiStatusFile;
  error?: string;
  message?: string;
}

export async function refreshPropisiStatusAction(): Promise<RefreshPropisiResult> {
  try {
    const updatedStatus = await runPropisiCheck();
    revalidatePath('/propisi');
    revalidatePath('/');
    revalidatePath('/savjetnik');

    const total = updatedStatus.results.length;
    const outdated = updatedStatus.outdatedCount ?? 0;
    const warnings = updatedStatus.warningCount ?? 0;
    const unverified = updatedStatus.unverifiedCount ?? 0;
    const verified = updatedStatus.verifiedCount ?? Math.max(0, total - unverified);

    let message: string;
    if (outdated > 0) {
      message = `Provjera dovršena: pronađene su nove NN izmjene za ${outdated} propisa${
        warnings > 0 ? ` (uz ${warnings} upozorenja pri dohvatu)` : ''
      }.`;
    } else if (warnings > 0) {
      message = `Provjera dovršena uz upozorenja: ${warnings} propisa nije bilo moguće provjeriti na zakon.hr.`;
    } else {
      message = `Provjera dovršena: svih ${verified} povezanih propisa usklađeno je s Narodnim novinama${
        unverified > 0 ? ` (${unverified} lokalni izvor bez automatske provjere)` : ''
      }.`;
    }

    return {
      success: true,
      status: updatedStatus,
      message,
    };
  } catch (err: any) {
    console.error('Greška pri osvježavanju statusa propisa:', err);
    return {
      success: false,
      error: err.message || 'Došlo je do greške prilikom provjere ažurnosti propisa.',
    };
  }
}

export async function getPropisiStatusAction(): Promise<PropisiStatusFile | null> {
  try {
    return await readStoredPropisiStatus();
  } catch (err) {
    console.error('Greška pri čitanju statusa propisa:', err);
    return null;
  }
}

export interface PropisImportPreviewResult {
  success?: boolean;
  error?: string;
  naziv?: string;
  kratica?: string;
  tip?: PropisDef['tip'];
  podrucje?: PropisDef['podrucje'];
  nn?: string;
  opis?: string;
  url?: string;
  izvorTip?: 'narodne-novine' | 'zakon.hr' | 'datoteka' | 'tekst';
  articles?: ParsedPropisArticle[];
  alreadyExists?: boolean;
  existingArticleCount?: number;
}

/**
 * Korak 1 ručnog unosa propisa: dohvat/parsiranje s URL-a (NN / zakon.hr), iz datoteke (PDF/DOCX/DOC/TXT) ili zalijepljenog teksta
 */
export async function previewPropisImportAction(
  formData: FormData
): Promise<PropisImportPreviewResult> {
  try {
    const mode = ((formData.get('mode') as string) || 'url').trim();
    const urlParam = ((formData.get('url') as string) || '').trim();
    const rawTextParam = ((formData.get('rawText') as string) || '').trim();
    const file = formData.get('file') as File | null;

    const hintNaziv = ((formData.get('hintNaziv') as string) || '').trim();
    const hintKratica = ((formData.get('hintKratica') as string) || '').trim();
    const hintPodrucje = ((formData.get('hintPodrucje') as string) || '').trim() as
      | PropisDef['podrucje']
      | '';
    const hintTip = ((formData.get('hintTip') as string) || '').trim() as PropisDef['tip'] | '';
    const hintNn = ((formData.get('hintNn') as string) || '').trim();
    const hintOpis = ((formData.get('hintOpis') as string) || '').trim();

    let parsed;

    if (mode === 'url') {
      if (!urlParam) {
        return { error: 'Molimo unesite poveznicu (URL) s narodne-novine.nn.hr ili zakon.hr.' };
      }
      parsed = await fetchPropisFromUrl(urlParam);
    } else if (mode === 'file') {
      if (!file || file.size === 0) {
        return { error: 'Molimo priložite datoteku propisa (PDF, Word ili TXT).' };
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const extracted = await parseFileBufferWithOcrFallback(buffer, file.name, file.type);
      if (!extracted?.rawText || extracted.rawText.trim().length < 50) {
        return { error: 'Iz priložene datoteke nije bilo moguće izdvojiti dovoljno teksta.' };
      }
      parsed = parsePlainTextPropis(extracted.rawText, file.name);
    } else {
      if (rawTextParam.length < 50) {
        return { error: 'Molimo zalijepite tekst propisa (minimalno 50 znakova).' };
      }
      parsed = parsePlainTextPropis(rawTextParam);
    }

    if (!parsed.articles || parsed.articles.length === 0) {
      return {
        error:
          'U tekstu nije prepoznat niti jedan članak u obliku "Članak 1.", "Članak 2." itd. Provjerite izvor ili format teksta.',
      };
    }

    const finalNaziv = hintNaziv || parsed.naziv || 'Novi propis';
    const finalTip = hintTip || inferTipFromTitle(finalNaziv) || parsed.tip;
    const finalKratica = hintKratica || inferKraticaFromTitle(finalNaziv, finalTip) || parsed.kratica;
    const finalPodrucje = hintPodrucje || inferPodrucjeFromTitle(finalNaziv) || parsed.podrucje;
    const finalNn = hintNn || parsed.nn || '';
    const finalOpis = hintOpis || parsed.opis || '';

    // Provjeri postoji li već propis istog naziva u bazi
    const { count: existingCount } = await db
      .from('zakoni')
      .select('id', { count: 'exact', head: true })
      .eq('naziv_zakona', finalNaziv);

    return {
      success: true,
      naziv: finalNaziv,
      kratica: finalKratica,
      tip: finalTip,
      podrucje: finalPodrucje,
      nn: finalNn,
      opis: finalOpis,
      url: parsed.url,
      izvorTip: parsed.izvorTip,
      articles: parsed.articles,
      alreadyExists: (existingCount ?? 0) > 0,
      existingArticleCount: existingCount ?? 0,
    };
  } catch (err: any) {
    console.error('previewPropisImportAction Error:', err);
    return { error: err.message || 'Neočekivana greška prilikom obrade propisa.' };
  }
}

export interface PublishPropisPayload {
  naziv: string;
  kratica: string;
  tip: PropisDef['tip'];
  podrucje: PropisDef['podrucje'];
  nn: string;
  opis: string;
  url?: string;
  articles: ParsedPropisArticle[];
  replaceExisting?: boolean;
}

/**
 * Korak 2 ručnog unosa propisa: generira 768-dim vektore, upisuje u Supabase 'zakoni'
 * i pohranjuje metapodatke u lokalni katalog ručnih propisa.
 */
export async function confirmPublishPropisAction(payload: PublishPropisPayload): Promise<{
  success?: boolean;
  error?: string;
  naziv?: string;
  savedCount?: number;
  deletedCount?: number;
}> {
  const naziv = (payload.naziv || '').trim();
  const kratica = (payload.kratica || '').trim().toUpperCase();
  const articles = (payload.articles || []).filter(
    (a) => a.clanak_broj?.trim() && a.tekst?.trim()
  );

  if (!naziv) {
    return { error: 'Naziv propisa je obavezan.' };
  }
  if (articles.length === 0) {
    return { error: 'Propis mora sadržavati barem jedan važeći članak.' };
  }

  try {
    // Provjera duplikata ako korisnik nije odabrao zamjenu
    const { count: existingCount } = await db
      .from('zakoni')
      .select('id', { count: 'exact', head: true })
      .eq('naziv_zakona', naziv);

    if ((existingCount ?? 0) > 0 && !payload.replaceExisting) {
      return {
        error: `Propis "${naziv}" već postoji u bazi (${existingCount} članaka). Označite opciju za zamjenu postojeće verzije ako ga želite ažurirati.`,
      };
    }

    const { savedCount, deletedCount } = await embedAndSavePropisToDb({
      naziv,
      articles,
      replaceExisting: Boolean(payload.replaceExisting),
    });

    // Ako propis nije u ugrađenoj listi PROPISI_MAP, spremi njegove metapodatke u custom-propisi.json;
    // ako jest ugrađeni propis i unesena je NN oznaka, spremi NN override kako bi provjera ažurnosti odmah vidjela novu verziju
    const cleanNn = (payload.nn || '').trim();
    if (!PROPISI_MAP[naziv]) {
      await upsertCustomPropis({
        naziv,
        kratica: kratica || inferKraticaFromTitle(naziv, payload.tip || 'Zakon'),
        podrucje: payload.podrucje || 'Opći upravni propisi',
        tip: payload.tip || 'Zakon',
        nn: cleanNn,
        izvor: payload.url?.includes('zakon.hr') ? 'zakon.hr' : 'lokalno',
        url: payload.url?.trim() || undefined,
        opis: (payload.opis || '').trim() || undefined,
        custom: true,
        addedAt: new Date().toISOString(),
      });
    } else if (cleanNn) {
      await upsertPropisNnOverride(naziv, cleanNn);
    }

    revalidatePath('/propisi');
    revalidatePath('/savjetnik');
    revalidatePath('/izrada-propisa');
    revalidatePath('/');

    return {
      success: true,
      naziv,
      savedCount,
      deletedCount,
    };
  } catch (err: any) {
    console.error('confirmPublishPropisAction Error:', err);
    return { error: err.message || 'Neočekivana greška prilikom spremanja propisa u bazu.' };
  }
}

export interface SyncPropisResult {
  success: boolean;
  status?: PropisiStatusFile;
  savedCount?: number;
  deletedCount?: number;
  nn?: string;
  message?: string;
  error?: string;
}

/**
 * Automatsko prihvaćanje i sinkronizacija novih NN izmjena za pojedini propis sa zakon.hr
 * (dohvaća najnoviji pročišćeni tekst, generira 768-dim vektore, ažurira Supabase 'zakoni',
 * sprema novu NN oznaku i ponovno osvježava status ažurnosti).
 */
export async function syncPropisFromZakonHrAction(
  kraticaOrNaziv: string
): Promise<SyncPropisResult> {
  const key = (kraticaOrNaziv || '').trim();
  if (!key) {
    return { success: false, error: 'Nije naveden propis za ažuriranje.' };
  }

  try {
    const customPropisi = await readCustomPropisi();
    const allPropisi: PropisDef[] = [
      ...PROPISI_LIST,
      ...customPropisi.filter((cp) => !PROPISI_LIST.some((p) => p.naziv === cp.naziv)),
    ];

    const propis = allPropisi.find(
      (p) =>
        p.kratica.toLowerCase() === key.toLowerCase() ||
        p.naziv.toLowerCase() === key.toLowerCase()
    );

    if (!propis) {
      return { success: false, error: `Propis "${key}" nije pronađen u katalogu.` };
    }

    const sourceUrl = getCheckUrlForPropis(propis);
    if (!sourceUrl || /cms\.htm\?id=/i.test(sourceUrl)) {
      return {
        success: false,
        error: `Propis "${propis.kratica}" nema izravnu poveznicu na pročišćeni tekst za automatsko ažuriranje.`,
      };
    }

    const parsed = await fetchPropisFromUrl(sourceUrl);
    if (!parsed.articles || parsed.articles.length < 5) {
      return {
        success: false,
        error: `Na portalu zakon.hr nije dostupan cjeloviti tekst za ${propis.kratica} (dohvaćeno samo ${parsed.articles?.length ?? 0} članaka). Postojeći tekst u bazi je sačuvan.`,
      };
    }

    // Zaštita od prepisivanja cjelovitog lokalnog propisa skraćenim (paywall) pregledom sa zakon.hr
    const { count: existingCount } = await db
      .from('zakoni')
      .select('id', { count: 'exact', head: true })
      .eq('naziv_zakona', propis.naziv);

    if ((existingCount ?? 0) > 10 && parsed.articles.length < Math.floor((existingCount ?? 0) * 0.5)) {
      return {
        success: false,
        error: `Portal zakon.hr vratio je nepotpun tekst za ${propis.kratica} (${parsed.articles.length} od ${existingCount} članaka — vjerojatno je zaključan za pretplatnike). Postojeći članci u bazi nisu dirani.`,
      };
    }

    const { savedCount, deletedCount } = await embedAndSavePropisToDb({
      naziv: propis.naziv,
      articles: parsed.articles,
      replaceExisting: true,
    });

    const newNn = (parsed.nn || '').trim();
    if (newNn) {
      await upsertPropisNnOverride(propis.naziv, newNn);
      if (!PROPISI_MAP[propis.naziv]) {
        const existingCustom = customPropisi.find((cp) => cp.naziv === propis.naziv);
        if (existingCustom) {
          await upsertCustomPropis({
            ...existingCustom,
            nn: newNn,
          });
        }
      }
    }

    const updatedStatus = await runPropisiCheck();

    revalidatePath('/propisi');
    revalidatePath('/savjetnik');
    revalidatePath('/izrada-propisa');
    revalidatePath('/');

    return {
      success: true,
      status: updatedStatus,
      savedCount,
      deletedCount,
      nn: newNn || undefined,
      message: `${propis.kratica} (${propis.naziv}) uspješno je ažuriran u bazi (${savedCount} članaka${newNn ? `, ${newNn}` : ''}).`,
    };
  } catch (err: any) {
    console.error('syncPropisFromZakonHrAction Error:', err);
    return {
      success: false,
      error: err?.message || 'Neočekivana greška prilikom sinkronizacije propisa sa zakon.hr.',
    };
  }
}

/**
 * Potvrđuje NN oznaku u evidenciji kada je pročišćeni tekst propisa već ažuriran u bazi
 * (npr. kod lokalno unesenih ili paywallom zaštićenih podzakonskih propisa).
 */
export async function acknowledgePropisNnAction(
  nazivPropisa: string,
  liveNn: string
): Promise<SyncPropisResult> {
  const cleanNaziv = (nazivPropisa || '').trim();
  const cleanNn = (liveNn || '').trim();

  if (!cleanNaziv || !cleanNn) {
    return { success: false, error: 'Nedostaje naziv propisa ili važeća NN oznaka.' };
  }

  try {
    await upsertPropisNnOverride(cleanNaziv, cleanNn);

    if (!PROPISI_MAP[cleanNaziv]) {
      const customPropisi = await readCustomPropisi();
      const existingCustom = customPropisi.find((cp) => cp.naziv === cleanNaziv);
      if (existingCustom) {
        await upsertCustomPropis({
          ...existingCustom,
          nn: cleanNn,
        });
      }
    }

    const updatedStatus = await runPropisiCheck();

    revalidatePath('/propisi');
    revalidatePath('/savjetnik');
    revalidatePath('/izrada-propisa');
    revalidatePath('/');

    return {
      success: true,
      status: updatedStatus,
      nn: cleanNn,
      message: `NN oznaka za "${cleanNaziv}" ažurirana je na ${cleanNn}.`,
    };
  } catch (err: any) {
    console.error('acknowledgePropisNnAction Error:', err);
    return {
      success: false,
      error: err?.message || 'Greška pri potvrđivanju NN oznake propisa.',
    };
  }
}

/**
 * Brisanje ručno dodanog propisa iz Supabase tablice 'zakoni' i lokalnog kataloga.
 */
export async function deleteCustomPropisAction(nazivZakona: string): Promise<{
  success?: boolean;
  error?: string;
}> {
  const naziv = (nazivZakona || '').trim();
  if (!naziv) {
    return { error: 'Naziv propisa je obavezan.' };
  }

  if (PROPISI_MAP[naziv]) {
    return { error: 'Temeljni sistemski propisi ne mogu se obrisati iz sučelja.' };
  }

  try {
    const { error } = await db.from('zakoni').delete().eq('naziv_zakona', naziv);
    if (error) {
      return { error: `Greška pri brisanju iz baze: ${error.message}` };
    }

    await removeCustomPropis(naziv);
    await removePropisStructure(naziv);

    revalidatePath('/propisi');
    revalidatePath('/savjetnik');
    revalidatePath('/izrada-propisa');
    revalidatePath('/');

    return { success: true };
  } catch (err: any) {
    console.error('deleteCustomPropisAction Error:', err);
    return { error: err.message || 'Neočekivana greška pri brisanju propisa.' };
  }
}
