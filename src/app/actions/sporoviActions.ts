'use server';

import fs from 'fs';
import path from 'path';
import { revalidatePath } from 'next/cache';
import {
  parseExcelSporoviAsync,
  saveSporOverrideAsync,
  getCustomSporoviAsync,
  saveCustomSporAsync,
  parseTroskoviInfo,
  extractDeadline,
  detectIsSutnjaText,
  enrichSporCalculations,
  type UpravniSpor,
  type SporOverride,
  E_KOMUNIKACIJA_PATH,
} from '@/lib/upravni-sporovi';
import {
  findLinkedZupRjesenjeForQuery,
  buildAutoNoteForIssuedRjesenje,
  enrichSporoviWithZupRjesenja,
  extractUpIKlase,
} from '@/lib/spor-zup-matcher';
import {
  parseCourtPacket,
  type CourtPacketType,
  type ExtractedCourtCase,
} from '@/lib/court-packet-parser';
import {
  matchExtractedToExistingSpor,
  computeOfficialSporStats,
  normalizePoslovniBroj,
  type OfficialSporStats,
} from '@/lib/spor-matcher';
import { supabaseServer } from '@/lib/supabase-server';
import { supabase } from '@/lib/supabase';
import {
  META_DOC_TYPE,
  decodePredmetMetaUrl,
  encodePredmetMetaUrl,
  type PredmetExtendedMeta,
} from '@/lib/predmet-meta';

export interface OneDriveSubfolderItem {
  name: string;
  relativePath: string;
  mtime: string;
  pdfCount: number;
  isPresudaHint: boolean;
}

export interface OneDriveFolderItem {
  name: string;
  mtime: string;
  latestMtime: string;
  pdfCount: number;
  subfolders: OneDriveSubfolderItem[];
}

function isPresudaFolderName(name: string): boolean {
  return /presud|obustav|odbij|usvaj|odbaciv|rje[šs]enj|odluk|vus|[žz]alb/i.test(name);
}

async function attachContextToExtracted(
  extracted: ExtractedCourtCase,
  izvorMapa?: string
): Promise<ExtractedCourtCase> {
  if (izvorMapa) {
    extracted.izvorMapa = izvorMapa;
  }

  // 1. Poveži s postojećim upravnim sporom iz tablice/baze
  let allSporovi: UpravniSpor[] = [];
  try {
    const parsed = await parseExcelSporoviAsync(false);
    allSporovi = parsed.sporovi || [];
  } catch (err) {
    console.warn('Greška pri učitavanju postojećih sporova za uparivanje:', err);
  }

  const matchResult = matchExtractedToExistingSpor(
    {
      poslovniBroj: extracted.poslovniBroj,
      sekundarniPoslovniBrojevi: extracted.sekundarniPoslovniBrojevi,
      tuzitelj: extracted.tuzitelj,
      oib: extracted.oib,
      pobijaniAkt: extracted.pobijaniAkt,
      prvostupanjskiAkt: extracted.prvostupanjskiAkt,
      sud: extracted.sud,
    },
    allSporovi
  );

  if (matchResult.candidates.length > 0) {
    extracted.candidateSporovi = matchResult.candidates.map((c) => ({
      spor: c.spor,
      score: c.score,
      confidence: c.confidence,
      reasonLabel: c.reasonLabel,
    }));
  }

  if (matchResult.matchedSpor) {
    const existing = matchResult.matchedSpor;
    extracted.matchedSpor = existing;
    extracted.matchInfo = {
      confidence: matchResult.confidence || 'visoka',
      reason: matchResult.reason || 'poslovni_broj',
      reasonLabel: matchResult.reasonLabel || `Prepoznato po: ${existing.poslovniBroj}`,
    };

    // Sačuvaj puni kontekst iz postojećeg spora!
    if (existing.rjesavatelj && existing.rjesavatelj.trim()) {
      extracted.rjesavateljPreporuka = existing.rjesavatelj.trim();
    }
    if (existing.tuzitelj && existing.tuzitelj.trim()) {
      extracted.tuzitelj = existing.tuzitelj.trim();
    }
    if (existing.oib && !extracted.oib) {
      extracted.oib = existing.oib;
    }
    if (existing.predmet && existing.predmet.trim()) {
      extracted.predmet = existing.predmet.trim();
    }
    if (existing.upIiRjesenje && existing.upIiRjesenje.trim()) {
      extracted.pobijaniAkt = existing.upIiRjesenje.trim();
    }
    extracted.vrstaSpora = existing.isSutnjaUprave ? 'Šutnja uprave' : 'Pobijanje rješenja';

    // Za presude VUSRH zadrži izvorni sud i poslovni broj u identitetu spora, dok VUSRH ide u visokiUpravniSud
    if (!extracted.presudaPodaci?.jeVusrh) {
      if (existing.poslovniBroj) extracted.poslovniBroj = existing.poslovniBroj;
      if (existing.sud) extracted.sud = existing.sud;
    }

    if (extracted.rjesavateljPreporuka) {
      extracted.rjesavateljStats = computeOfficialSporStats(
        extracted.rjesavateljPreporuka,
        allSporovi
      );
    }
  }

  // 2. Poveži s drugostupanjskim ZUP predmetom u Supabase bazi
  try {
    const matchedZup = await findLinkedZupRjesenjeForQuery({
      pobijaniAkt: extracted.pobijaniAkt,
      prvostupanjskiAkt: extracted.prvostupanjskiAkt,
      tuzitelj: extracted.tuzitelj,
      oib: extracted.oib,
    });

    if (matchedZup) {
      extracted.povezaniPredmet = {
        ...matchedZup,
        id: matchedZup.predmetId,
      };
      if (
        extracted.tipPaketa === 'nova_tuzba' &&
        extracted.vrstaSpora === 'Šutnja uprave' &&
        matchedZup.doneseno
      ) {
        extracted.autoBiljeska = buildAutoNoteForIssuedRjesenje(matchedZup);
      }
      // Ako nije pronađen postojeći spor, a povezani ZUP spis ima službenika, predloži njega!
      if (!extracted.rjesavateljPreporuka && matchedZup.sluzbenikIme) {
        extracted.rjesavateljPreporuka = matchedZup.sluzbenikIme;
        extracted.rjesavateljStats = computeOfficialSporStats(
          matchedZup.sluzbenikIme,
          allSporovi
        );
      }
    }
  } catch (err) {
    console.warn('Greška pri povezivanju uvezenog paketa sa ZUP bazom:', err);
  }

  return extracted;
}

async function syncDisputeOutcomeToLinkedZupPredmet(params: {
  predmetId?: string;
  poslovniBroj: string;
  sud: string;
  ishod: string;
  datumPresude?: string;
}): Promise<boolean> {
  if (!params.predmetId || !params.ishod) return false;
  try {
    const db = supabaseServer || supabase;
    if (!db) return false;

    const { data: existing } = await db
      .from('dokumenti')
      .select('id, storage_url')
      .eq('predmet_id', params.predmetId)
      .eq('tip_dokumenta', META_DOC_TYPE)
      .maybeSingle();

    const current: PredmetExtendedMeta = existing
      ? decodePredmetMetaUrl(existing.storage_url)
      : {};
    const merged: PredmetExtendedMeta = {
      ...current,
      upravni_spor_broj: params.poslovniBroj,
      upravni_spor_sud: params.sud,
      upravni_spor_ishod: params.ishod,
      upravni_spor_datum_presude: params.datumPresude || current.upravni_spor_datum_presude,
    };
    const encodedUrl = encodePredmetMetaUrl(merged);

    if (existing?.id) {
      await db.from('dokumenti').update({ storage_url: encodedUrl }).eq('id', existing.id);
    } else {
      await db.from('dokumenti').insert({
        predmet_id: params.predmetId,
        tip_dokumenta: META_DOC_TYPE,
        storage_url: encodedUrl,
        raw_text: '',
      });
    }
    return true;
  } catch (err) {
    console.warn('Upozorenje pri ažuriranju povezanog ZUP predmeta ishodom spora:', err);
    return false;
  }
}

export interface SporoviStats {
  total: number;
  uTijeku: number;
  predVusrh: number;
  cekaOdgovorNaZalbu: number;
  hitni: number;
  istekli: number;
  danasIKriticno: number;
  sutnjaUprave: number;
  presudeni: number;
  troskoviZaPlacanje: number;
  troskoviZuto: number;
  troskoviSmedje: number;
  troskoviPlaceno: number;
  troskoviRijeseno: number;
  troskoviUkupno: number;
  hitniTroskovi: number;
  uklonjeni: number;
}

export async function getUpravniSporoviAction(forceRefresh = false): Promise<{
  success: boolean;
  sporovi: UpravniSpor[];
  stats: SporoviStats;
  lastModified: string;
  source: 'live' | 'cache';
  error?: string;
}> {
  try {
    const result = await parseExcelSporoviAsync(forceRefresh);
    const sporovi = result.sporovi;

    const stats: SporoviStats = {
      total: sporovi.length,
      uTijeku: 0,
      predVusrh: 0,
      cekaOdgovorNaZalbu: 0,
      hitni: 0,
      istekli: 0,
      danasIKriticno: 0,
      sutnjaUprave: 0,
      presudeni: 0,
      troskoviZaPlacanje: 0,
      troskoviZuto: 0,
      troskoviSmedje: 0,
      troskoviPlaceno: 0,
      troskoviRijeseno: 0,
      troskoviUkupno: 0,
      hitniTroskovi: 0,
      uklonjeni: 0,
    };

    for (const s of sporovi) {
      if (s.isDismissed) {
        stats.uklonjeni++;
        continue; // Discard from active stats
      }

      if (s.isPredVusrh) {
        stats.predVusrh++;
        if (s.cekaOdgovorNaZalbu) {
          stats.cekaOdgovorNaZalbu++;
        }
      }

      const isKonacnoRijeseno = Boolean(s.isPresudeno && !s.cekaAktPoPresudi && !s.isPredVusrh);
      if (isKonacnoRijeseno) {
        stats.presudeni++;
      } else {
        stats.uTijeku++;
      }

      if (s.isSutnjaUprave) {
        stats.sutnjaUprave++;
      }

      const isHitno = ['isteklo', 'danas', 'kriticno', 'hitno'].includes(s.hitnost);
      const isPendingAction = !s.isPresudeno
        ? !s.isOdgovoreno
        : Boolean(s.cekaAktPoPresudi || s.cekaOdgovorNaZalbu);
      if (isHitno && isPendingAction) {
        stats.hitni++;
        if (s.hitnost === 'isteklo') {
          stats.istekli++;
        } else if (s.hitnost === 'danas' || s.hitnost === 'kriticno') {
          stats.danasIKriticno++;
        }
      }

      if (s.troskoviInfo?.imaTroskova) {
        stats.troskoviUkupno++;
        if (s.troskoviInfo.status === 'placeno') {
          stats.troskoviPlaceno++;
          stats.troskoviRijeseno++;
        } else if (
          s.troskoviInfo.status === 'poslan_nalog' ||
          s.troskoviInfo.bojaOznake === 'smedje' ||
          s.troskoviInfo.bojaOznake === 'zeleno'
        ) {
          stats.troskoviSmedje++;
          stats.troskoviRijeseno++;
        } else {
          stats.troskoviZuto++;
          stats.troskoviZaPlacanje++;
          if (['isteklo', 'danas', 'kriticno', 'hitno'].includes(s.troskoviInfo.hitnost)) {
            stats.hitniTroskovi++;
          }
        }
      }
    }

    return {
      success: true,
      sporovi,
      stats,
      lastModified: result.lastModified,
      source: result.source,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('getUpravniSporoviAction error:', message);
    return {
      success: false,
      sporovi: [],
      stats: {
        total: 0,
        uTijeku: 0,
        predVusrh: 0,
        cekaOdgovorNaZalbu: 0,
        hitni: 0,
        istekli: 0,
        danasIKriticno: 0,
        sutnjaUprave: 0,
        presudeni: 0,
        troskoviZaPlacanje: 0,
        troskoviZuto: 0,
        troskoviSmedje: 0,
        troskoviPlaceno: 0,
        troskoviRijeseno: 0,
        troskoviUkupno: 0,
        hitniTroskovi: 0,
        uklonjeni: 0,
      },
      lastModified: '',
      source: 'cache',
      error: message,
    };
  }
}

/**
 * Analizira prenesene PDF datoteke iz paketa e-Komunikacije i automatski ih povezuje s postojećim sporom i službenikom.
 */
export async function analyzeCourtPacketAction(formData: FormData): Promise<{
  success: boolean;
  data?: ExtractedCourtCase;
  error?: string;
}> {
  try {
    const files = formData.getAll('files') as File[];
    if (!files || files.length === 0) {
      return { success: false, error: 'Niste priložili niti jednu datoteku.' };
    }

    const fileInputs = await Promise.all(
      files.map(async (f) => ({
        name: f.name,
        buffer: Buffer.from(await f.arrayBuffer()),
      }))
    );

    const extracted = await attachContextToExtracted(await parseCourtPacket(fileInputs));

    return { success: true, data: extracted };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('analyzeCourtPacketAction error:', msg);
    return { success: false, error: msg || 'Greška pri analizi paketa dokumenata.' };
  }
}

/**
 * Prikazuje popis mapa (uključujući podmape poput 'presuda 1.12.2026') unutar lokalnog OneDrive direktorija e_komunikacija sa sudovima.
 */
export async function listOneDriveFoldersAction(): Promise<{
  success: boolean;
  folders: OneDriveFolderItem[];
  basePath: string;
}> {
  try {
    if (!fs.existsSync(E_KOMUNIKACIJA_PATH)) {
      return { success: false, folders: [], basePath: E_KOMUNIKACIJA_PATH };
    }

    const items = fs.readdirSync(E_KOMUNIKACIJA_PATH, { withFileTypes: true });
    const folders: OneDriveFolderItem[] = items
      .filter((d) => d.isDirectory())
      .map((d) => {
        const full = path.join(E_KOMUNIKACIJA_PATH, d.name);
        const stat = fs.statSync(full);
        let rootPdfCount = 0;
        let latestTime = stat.mtime.getTime();
        const subfolders: OneDriveSubfolderItem[] = [];

        try {
          const children = fs.readdirSync(full, { withFileTypes: true });
          for (const ch of children) {
            if (ch.isFile() && ch.name.toLowerCase().endsWith('.pdf')) {
              rootPdfCount++;
            } else if (ch.isDirectory()) {
              const subFull = path.join(full, ch.name);
              try {
                const subStat = fs.statSync(subFull);
                const subFiles = fs.readdirSync(subFull);
                const subPdfCount = subFiles.filter((f) => f.toLowerCase().endsWith('.pdf')).length;
                if (subPdfCount > 0) {
                  if (subStat.mtime.getTime() > latestTime) {
                    latestTime = subStat.mtime.getTime();
                  }
                  subfolders.push({
                    name: ch.name,
                    relativePath: `${d.name}/${ch.name}`,
                    mtime: subStat.mtime.toISOString(),
                    pdfCount: subPdfCount,
                    isPresudaHint: isPresudaFolderName(ch.name),
                  });
                }
              } catch {
                // Ignore inaccessible subfolder
              }
            }
          }
        } catch {
          // Ignore inaccessible directory
        }

        subfolders.sort((a, b) => new Date(b.mtime).getTime() - new Date(a.mtime).getTime());

        return {
          name: d.name,
          mtime: stat.mtime.toISOString(),
          latestMtime: new Date(latestTime).toISOString(),
          pdfCount: rootPdfCount,
          subfolders,
        };
      })
      .sort((a, b) => new Date(b.latestMtime).getTime() - new Date(a.latestMtime).getTime())
      .slice(0, 20);

    return { success: true, folders, basePath: E_KOMUNIKACIJA_PATH };
  } catch (err) {
    console.error('listOneDriveFoldersAction error:', err);
    return { success: false, folders: [], basePath: E_KOMUNIKACIJA_PATH };
  }
}

/**
 * Čita datoteke izravno iz odabrane mape ili podmape na OneDrive-u
 * (npr. 'Frano Ćalušić - Us l - 1222_25/presuda 1.12.2026' ili 'Matko Vela - Us I_2546_26').
 */
export async function analyzeFromOneDriveFolderAction(relativeFolderPath: string): Promise<{
  success: boolean;
  data?: ExtractedCourtCase;
  error?: string;
}> {
  try {
    const baseResolved = path.resolve(E_KOMUNIKACIJA_PATH);
    const targetDir = path.resolve(baseResolved, relativeFolderPath);

    // Sigurnosna provjera da putanja ne izlazi izvan OneDrive direktorija e_komunikacija
    if (!targetDir.startsWith(baseResolved)) {
      return { success: false, error: 'Neispravna putanja mape.' };
    }

    if (!fs.existsSync(targetDir)) {
      return { success: false, error: `Mapa ne postoji: ${targetDir}` };
    }

    const filesInDir = fs.readdirSync(targetDir);
    const pdfFiles = filesInDir.filter((f) => f.toLowerCase().endsWith('.pdf'));

    if (pdfFiles.length === 0) {
      return { success: false, error: 'U odabranoj mapi nema PDF datoteka.' };
    }

    const fileInputs = pdfFiles.map((name) => {
      const full = path.join(targetDir, name);
      return {
        name,
        buffer: fs.readFileSync(full),
      };
    });

    const extracted = await attachContextToExtracted(
      await parseCourtPacket(fileInputs),
      relativeFolderPath
    );
    return { success: true, data: extracted };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('analyzeFromOneDriveFolderAction error:', msg);
    return { success: false, error: msg };
  }
}

/**
 * Uvodi uvezenu presudu / odluku / podnesak iz e-Komunikacije u POSTOJEĆI upravni spor:
 * - čuva postojeći kontekst (rješavatelja, pobijani akt, datum tužbe, odgovor na tužbu)
 * - ažurira presudu, datum primitka presude, troškove, akt po presudi, žalbu/VUSRH i bilješke
 * - automatski prebacuje spor iz "Bez presude" u "Presuđeno / Završeno" (ili u Radar rokova ako postoji obveza donošenja II. rješenja)
 * - ažurira evidenciju službenika (rješavatelja) i povezani ZUP predmet u Supabaseu
 */
export async function applyImportedPacketToSporAction(payload: {
  targetSporId: string;
  targetPoslovniBroj: string;
  tipPaketa: CourtPacketType;
  presudaTroskovi?: string;
  datumZapPresude?: string;
  aktUpIiPoPresudi?: string;
  zalbaPresuda?: string;
  visokiUpravniSud?: string;
  rjesavatelj?: string;
  oib?: string;
  upIiRjesenje?: string;
  predmet?: string;
  isSutnjaUprave?: boolean;
  odgovorNaTuzbu?: string;
  novaBiljeska?: string;
  zamijeniNapomenu?: boolean;
  povezaniZupPredmetId?: string;
  datumPresude?: string;
}): Promise<{
  success: boolean;
  updatedSpor?: UpravniSpor;
  previousStatus?: 'u_radu' | 'pred_vusrh' | 'rijeseno';
  newStatus?: 'u_radu' | 'pred_vusrh' | 'rijeseno';
  movedToResolved?: boolean;
  movedToVusrh?: boolean;
  rjesavateljStats?: OfficialSporStats | null;
  zupPredmetUpdated?: boolean;
  error?: string;
}> {
  try {
    const currentRes = await parseExcelSporoviAsync(false);
    const targetNorm = normalizePoslovniBroj(payload.targetPoslovniBroj);

    const existing = currentRes.sporovi.find(
      (s) =>
        s.id === payload.targetSporId ||
        (payload.targetPoslovniBroj && s.poslovniBroj === payload.targetPoslovniBroj) ||
        (targetNorm && normalizePoslovniBroj(s.poslovniBroj)?.key === targetNorm.key)
    );

    if (!existing) {
      return {
        success: false,
        error: `Postojeći spor (${payload.targetPoslovniBroj || payload.targetSporId}) nije pronađen u evidenciji.`,
      };
    }

    const previousStatus: 'u_radu' | 'pred_vusrh' | 'rijeseno' = existing.isPredVusrh
      ? 'pred_vusrh'
      : existing.isPresudeno && !existing.cekaAktPoPresudi
      ? 'rijeseno'
      : 'u_radu';

    // Pametno spajanje napomene (čuvamo postojeće bilješke bez dupliranja)
    let finalNapomena = existing.vrijednostNapomena || '';
    const incomingNote = (payload.novaBiljeska || '').trim();
    if (payload.zamijeniNapomenu) {
      finalNapomena = incomingNote;
    } else if (incomingNote) {
      const existingNorm = finalNapomena.toLowerCase().replace(/\s+/g, ' ').trim();
      const incomingNorm = incomingNote.toLowerCase().replace(/\s+/g, ' ').trim();
      if (!existingNorm) {
        finalNapomena = incomingNote;
      } else if (!existingNorm.includes(incomingNorm)) {
        finalNapomena = `${finalNapomena} | ${incomingNote}`;
      }
    }

    const overridePatch: SporOverride = {
      // Čuvamo postojeće vrijednosti za sve što nije eksplicitno promijenjeno
      rjesavatelj:
        payload.rjesavatelj !== undefined && payload.rjesavatelj.trim()
          ? payload.rjesavatelj.trim()
          : existing.rjesavatelj,
      oib: payload.oib?.trim() || existing.oib,
      upIiRjesenje:
        payload.upIiRjesenje !== undefined && payload.upIiRjesenje.trim()
          ? payload.upIiRjesenje.trim()
          : existing.upIiRjesenje,
      predmet:
        payload.predmet !== undefined && payload.predmet.trim()
          ? payload.predmet.trim()
          : existing.predmet,
      isSutnjaUprave:
        payload.isSutnjaUprave !== undefined ? payload.isSutnjaUprave : existing.isSutnjaUprave,
      odgovorNaTuzbu:
        payload.odgovorNaTuzbu !== undefined && payload.odgovorNaTuzbu.trim()
          ? payload.odgovorNaTuzbu.trim()
          : existing.odgovorNaTuzbu,
      presudaTroskovi:
        payload.presudaTroskovi !== undefined && payload.presudaTroskovi.trim()
          ? payload.presudaTroskovi.trim()
          : existing.presudaTroskovi,
      datumZapPresude:
        payload.datumZapPresude !== undefined && payload.datumZapPresude.trim()
          ? payload.datumZapPresude.trim()
          : existing.datumZapPresude,
      aktUpIiPoPresudi:
        payload.aktUpIiPoPresudi !== undefined
          ? payload.aktUpIiPoPresudi.trim()
          : existing.aktUpIiPoPresudi,
      zalbaPresuda:
        payload.zalbaPresuda !== undefined && payload.zalbaPresuda.trim()
          ? payload.zalbaPresuda.trim()
          : existing.zalbaPresuda,
      visokiUpravniSud:
        payload.visokiUpravniSud !== undefined && payload.visokiUpravniSud.trim()
          ? payload.visokiUpravniSud.trim()
          : existing.visokiUpravniSud,
      vrijednostNapomena: finalNapomena,
    };

    const primaryKey = existing.poslovniBroj || existing.id;
    await saveSporOverrideAsync(primaryKey, overridePatch);
    if (existing.id && existing.poslovniBroj && existing.id !== existing.poslovniBroj) {
      await saveSporOverrideAsync(existing.id, overridePatch);
    }

    // Ako je spor izvorno custom (dodan kroz aplikaciju), ažuriraj i custom zapis
    if (existing.id.startsWith('custom-')) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const mergedCustom = enrichSporCalculations(
        {
          ...existing,
          oib: overridePatch.oib,
          rjesavatelj: overridePatch.rjesavatelj || existing.rjesavatelj,
          upIiRjesenje: overridePatch.upIiRjesenje || existing.upIiRjesenje,
          predmet: overridePatch.predmet || existing.predmet,
          isSutnjaUprave: Boolean(overridePatch.isSutnjaUprave),
          odgovorNaTuzbu: overridePatch.odgovorNaTuzbu || existing.odgovorNaTuzbu,
          presudaTroskovi: overridePatch.presudaTroskovi || existing.presudaTroskovi,
          datumZapPresude: overridePatch.datumZapPresude || existing.datumZapPresude,
          aktUpIiPoPresudi: overridePatch.aktUpIiPoPresudi ?? existing.aktUpIiPoPresudi,
          zalbaPresuda: overridePatch.zalbaPresuda || existing.zalbaPresuda,
          visokiUpravniSud: overridePatch.visokiUpravniSud || existing.visokiUpravniSud,
          vrijednostNapomena: overridePatch.vrijednostNapomena ?? existing.vrijednostNapomena,
        },
        today
      );
      await saveCustomSporAsync(mergedCustom);
    }

    // Ponovno učitaj svježe izračunate sporove
    const refreshedRes = await parseExcelSporoviAsync(false);
    const updatedSpor = refreshedRes.sporovi.find(
      (s) =>
        s.id === existing.id ||
        (existing.poslovniBroj && s.poslovniBroj === existing.poslovniBroj)
    );

    const newStatus: 'u_radu' | 'pred_vusrh' | 'rijeseno' = updatedSpor?.isPredVusrh
      ? 'pred_vusrh'
      : updatedSpor && updatedSpor.isPresudeno && !updatedSpor.cekaAktPoPresudi
      ? 'rijeseno'
      : 'u_radu';

    const rjesavateljIme = updatedSpor?.rjesavatelj || overridePatch.rjesavatelj || '';
    const rjesavateljStats = rjesavateljIme
      ? computeOfficialSporStats(rjesavateljIme, refreshedRes.sporovi)
      : null;

    // Ažuriraj i povezani ZUP predmet u Supabaseu ako postoji
    const zupId = payload.povezaniZupPredmetId || existing.povezanoRjesenje?.predmetId;
    const ishodForZup =
      updatedSpor?.isPredVusrh
        ? `${overridePatch.presudaTroskovi || updatedSpor.presudaTroskovi || 'Presuđeno I. st.'} (Žalba pred VUSRH u tijeku)`
        : overridePatch.visokiUpravniSud ||
          overridePatch.presudaTroskovi ||
          updatedSpor?.presudaTroskovi ||
          '';
    const zupPredmetUpdated = await syncDisputeOutcomeToLinkedZupPredmet({
      predmetId: zupId,
      poslovniBroj: updatedSpor?.poslovniBroj || existing.poslovniBroj,
      sud: updatedSpor?.sud || existing.sud,
      ishod: ishodForZup,
      datumPresude: payload.datumPresude || overridePatch.datumZapPresude,
    });

    revalidatePath('/');
    revalidatePath('/izvjestaji');
    revalidatePath('/arhiva');

    return {
      success: true,
      updatedSpor,
      previousStatus,
      newStatus,
      movedToResolved: previousStatus !== 'rijeseno' && newStatus === 'rijeseno',
      movedToVusrh: newStatus === 'pred_vusrh',
      rjesavateljStats,
      zupPredmetUpdated,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('applyImportedPacketToSporAction error:', msg);
    return { success: false, error: msg };
  }
}

/**
 * Sprema novi upravni spor u evidenciju (u Supabase bazu i lokalni cache).
 */
export async function saveNewSporAction(payload: {
  sud: string;
  poslovniBroj: string;
  tuzitelj: string;
  oib?: string;
  upIiRjesenje: string;
  predmet: string;
  rjesavatelj: string;
  tuzbaPreuzeta: string;
  odgovorNaTuzbu: string;
  vrstaSpora?: string;
  isSutnjaUprave?: boolean;
  presudaTroskovi?: string;
  datumZapPresude?: string;
  aktUpIiPoPresudi?: string;
  zalbaPresuda?: string;
  visokiUpravniSud?: string;
  vrijednostNapomena?: string;
}): Promise<{
  success: boolean;
  newSpor?: UpravniSpor;
  rjesavateljStats?: OfficialSporStats | null;
  error?: string;
}> {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const presuda = (payload.presudaTroskovi || '').trim();
    const datumZapPresude = (payload.datumZapPresude || '').trim();
    const aktPoPresudi = (payload.aktUpIiPoPresudi || '').trim();
    const zalba = (payload.zalbaPresuda || '').trim();
    const visokiUpravniSud = (payload.visokiUpravniSud || '').trim();
    const vrijednostNapomena = (payload.vrijednostNapomena || '').trim();
    const odgovor = (payload.odgovorNaTuzbu || '').trim();

    const isSutnja =
      payload.isSutnjaUprave !== undefined
        ? payload.isSutnjaUprave
        : detectIsSutnjaText(payload.vrstaSpora) ||
          detectIsSutnjaText(payload.upIiRjesenje) ||
          detectIsSutnjaText(payload.predmet) ||
          detectIsSutnjaText(payload.tuzitelj) ||
          detectIsSutnjaText(vrijednostNapomena);

    // Ako je šutnja uprave, osiguraj da upIiRjesenje jasno naznačava šutnju (uz očuvanje I. st. klase ako postoji)
    let normalizedUpIiRjesenje = (payload.upIiRjesenje || '').trim();
    if (isSutnja) {
      if (!normalizedUpIiRjesenje) {
        normalizedUpIiRjesenje = 'Šutnja uprave';
      } else if (!detectIsSutnjaText(normalizedUpIiRjesenje)) {
        const upIKlase = extractUpIKlase(normalizedUpIiRjesenje);
        normalizedUpIiRjesenje =
          upIKlase.length > 0
            ? `Šutnja uprave (I. stupanj: ${upIKlase[0]})`
            : `Šutnja uprave (${normalizedUpIiRjesenje})`;
      }
    }

    const isPresudeno = !!(presuda || datumZapPresude || aktPoPresudi);
    const isOdgovoreno =
      odgovor.toLowerCase().includes('odgovor') ||
      odgovor.toLowerCase().includes('poslan') ||
      odgovor.toLowerCase().includes('odg.') ||
      odgovor.toLowerCase().includes('kp');

    let rokDatumObj: Date | null = null;
    let rokDatumStr: string | null = null;
    let fazaOpis = 'Novi spor — čeka se izrada odgovora na tužbu';

    if (isPresudeno) {
      fazaOpis = presuda ? `Presuda: ${presuda}` : 'Presuđeno';
      if (aktPoPresudi && aktPoPresudi.toLowerCase().includes('rok')) {
        const actDeadline = extractDeadline(aktPoPresudi);
        if (actDeadline.deadlineDate) {
          rokDatumObj = actDeadline.deadlineDate;
          rokDatumStr = actDeadline.deadlineStr;
          fazaOpis = `Donošenje akta po presudi (${aktPoPresudi})`;
        }
      }
    } else if (isOdgovoreno) {
      fazaOpis = 'Odgovor na tužbu poslan — čeka se odluka suda';
    } else {
      const dInfo = extractDeadline(odgovor);
      rokDatumObj = dInfo.deadlineDate;
      rokDatumStr = dInfo.deadlineStr;
    }

    let danaDoRoka: number | null = null;
    let hitnost: UpravniSpor['hitnost'] = 'nepoznato';

    if (isPresudeno && !rokDatumObj) {
      hitnost = 'rijeseno';
    } else if (isOdgovoreno && !rokDatumObj) {
      hitnost = 'rijeseno';
    } else if (rokDatumObj) {
      const target = new Date(rokDatumObj);
      target.setHours(0, 0, 0, 0);
      const diffMs = target.getTime() - today.getTime();
      danaDoRoka = Math.round(diffMs / (1000 * 60 * 60 * 24));

      if (danaDoRoka < 0) hitnost = 'isteklo';
      else if (danaDoRoka === 0) hitnost = 'danas';
      else if (danaDoRoka <= 3) hitnost = 'kriticno';
      else if (danaDoRoka <= 10) hitnost = 'hitno';
      else hitnost = 'u_roku';
    } else {
      hitnost = 'kriticno';
    }

    const troskoviInfo = parseTroskoviInfo(
      presuda,
      aktPoPresudi,
      zalba,
      vrijednostNapomena,
      datumZapPresude,
      today
    );

    const existingCustom = await getCustomSporoviAsync();
    const maxExistingRbr =
      existingCustom.length > 0 ? Math.max(...existingCustom.map((s) => s.rbr || 0)) : 1000;
    const nextRbr = Math.max(1000, maxExistingRbr + 1);

    const baseNewSpor: UpravniSpor = {
      id: `custom-${Date.now()}`,
      rbr: nextRbr,
      rowNum: 9999,
      tuzitelj: payload.tuzitelj,
      oib: payload.oib,
      sud: payload.sud,
      poslovniBroj: payload.poslovniBroj,
      upIiRjesenje: normalizedUpIiRjesenje,
      predmet: payload.predmet,
      rjesavatelj: payload.rjesavatelj,
      tuzbaPreuzeta: payload.tuzbaPreuzeta,
      odgovorNaTuzbu: odgovor,
      presudaTroskovi: presuda,
      datumZapPresude: datumZapPresude,
      aktUpIiPoPresudi: aktPoPresudi,
      zalbaPresuda: zalba,
      visokiUpravniSud: visokiUpravniSud,
      vrijednostNapomena: vrijednostNapomena,
      rokDatum: rokDatumStr || undefined,
      danaDoRoka: danaDoRoka ?? undefined,
      isSutnjaUprave: isSutnja,
      manualSutnjaOverride: payload.isSutnjaUprave,
      isOdgovoreno,
      isPresudeno,
      hitnost,
      fazaOpis,
      troskoviInfo,
    };

    const enrichedBase = enrichSporCalculations(baseNewSpor, today);
    const [newSpor] = await enrichSporoviWithZupRjesenja([enrichedBase]);

    // 1. Spremi u Supabase bazu podataka
    await saveCustomSporAsync(newSpor);

    // 2. Opcionalno osvježi lokalni cache ako filesystem to dopušta
    try {
      const cachePath = path.join(process.cwd(), 'data', 'upravni-sporovi-cache.json');
      if (fs.existsSync(cachePath)) {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        const existingSporovi: UpravniSpor[] = cached.sporovi || [];
        const filtered = existingSporovi.filter((s) => s.poslovniBroj !== newSpor.poslovniBroj);
        const updated = [newSpor, ...filtered];
        fs.writeFileSync(
          cachePath,
          JSON.stringify(
            {
              fileMtime: cached.fileMtime || new Date().toISOString(),
              savedAt: new Date().toISOString(),
              count: updated.length,
              sporovi: updated,
            },
            null,
            2
          ),
          'utf8'
        );
      }
    } catch {
      // Ignoriraj EROFS na poslužitelju (Vercel)
    }

    const refreshed = await parseExcelSporoviAsync(false);
    const rjesavateljStats = payload.rjesavatelj
      ? computeOfficialSporStats(payload.rjesavatelj, refreshed.sporovi)
      : null;

    revalidatePath('/');
    revalidatePath('/izvjestaji');
    return { success: true, newSpor, rjesavateljStats };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Greška pri saveNewSporAction:', err);
    return { success: false, error: msg };
  }
}

export async function updateSporManualDetailsAction(payload: {
  id: string;
  poslovniBroj: string;
  aktUpIiPoPresudi?: string;
  odgovorNaTuzbu?: string;
  presudaTroskovi?: string;
  datumZapPresude?: string;
  zalbaPresuda?: string;
  visokiUpravniSud?: string;
  rjesavatelj?: string;
  vrijednostNapomena?: string;
  upIiRjesenje?: string;
  predmet?: string;
  isSutnjaUprave?: boolean;
}): Promise<{
  success: boolean;
  updatedSpor?: UpravniSpor;
  error?: string;
}> {
  try {
    const key = payload.poslovniBroj || payload.id;
    const updateData: SporOverride = {
      aktUpIiPoPresudi: payload.aktUpIiPoPresudi,
      odgovorNaTuzbu: payload.odgovorNaTuzbu,
      presudaTroskovi: payload.presudaTroskovi,
      datumZapPresude: payload.datumZapPresude,
      zalbaPresuda: payload.zalbaPresuda,
      visokiUpravniSud: payload.visokiUpravniSud,
      rjesavatelj: payload.rjesavatelj,
      vrijednostNapomena: payload.vrijednostNapomena,
    };
    if (payload.upIiRjesenje !== undefined) updateData.upIiRjesenje = payload.upIiRjesenje;
    if (payload.predmet !== undefined) updateData.predmet = payload.predmet;
    if (payload.isSutnjaUprave !== undefined) updateData.isSutnjaUprave = payload.isSutnjaUprave;

    await saveSporOverrideAsync(key, updateData);
    if (payload.id && payload.poslovniBroj && payload.id !== payload.poslovniBroj) {
      await saveSporOverrideAsync(payload.id, updateData);
    }

    const res = await parseExcelSporoviAsync(false);
    const updated = res.sporovi.find(
      (s) => s.id === payload.id || (payload.poslovniBroj && s.poslovniBroj === payload.poslovniBroj)
    );

    revalidatePath('/');
    revalidatePath('/izvjestaji');
    return {
      success: true,
      updatedSpor: updated,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('updateSporManualDetailsAction error:', msg);
    return { success: false, error: msg };
  }
}

export async function dismissSporAction(payload: {
  id: string;
  poslovniBroj?: string;
  reason?: string;
  unDismiss?: boolean;
}): Promise<{
  success: boolean;
  updatedSpor?: UpravniSpor;
  error?: string;
}> {
  try {
    const key = payload.poslovniBroj || payload.id;
    const overrideData = {
      isDismissed: !payload.unDismiss,
      dismissedReason: payload.unDismiss
        ? undefined
        : payload.reason || 'Ručno uklonjeno iz evidencije aktivnih sporova',
    };
    await saveSporOverrideAsync(key, overrideData);
    if (payload.id && payload.poslovniBroj && payload.id !== payload.poslovniBroj) {
      await saveSporOverrideAsync(payload.id, overrideData);
    }

    const res = await parseExcelSporoviAsync(false);
    const updated = res.sporovi.find(
      (s) => s.id === payload.id || (payload.poslovniBroj && s.poslovniBroj === payload.poslovniBroj)
    );

    revalidatePath('/');
    revalidatePath('/izvjestaji');
    return {
      success: true,
      updatedSpor: updated,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('dismissSporAction error:', msg);
    return { success: false, error: msg };
  }
}
