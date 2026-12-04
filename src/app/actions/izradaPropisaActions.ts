'use server';

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { revalidatePath } from 'next/cache';
import { generateText } from 'ai';
import { google } from '@/lib/google';
import {
  listPropisProjectSummaries,
  getPropisProject,
  createPropisProject,
  savePropisProject,
  deletePropisProject,
  listPropisDocuments,
  savePropisDocuments,
  updatePropisDocument,
  deletePropisDocument,
  readPropisChatHistory,
  writePropisChatHistory,
} from '@/lib/izrada-propisa-storage';
import {
  parsePropisBufferLocally,
  classifyPropisFile,
  scanLocalPropisFolder,
  detectSenderFromText,
  extractDateFromFileName,
  extractDateFromDocumentText,
  SUPPORTED_PROPIS_EXTENSIONS,
} from '@/lib/izrada-propisa-parser';
import {
  computeBufferSha256,
  deduplicateExistingDocuments,
  detectDocumentSeries,
  findPostParseDuplicate,
  findPreParseDuplicate,
  isGarbledPdfText,
  reconcileProjectDocumentVersions,
} from '@/lib/izrada-propisa-versioning';
import { parseNormativeDraft } from '@/lib/propis-article-parser';
import {
  PROPIS_DOC_ROLE_MAP,
  type PropisDocRole,
  type PropisFazaPostupka,
  type PropisVrstaAkta,
  type PropisDocument,
  type LocalFolderScanEntry,
  type PropisUploadSkipInfo,
  type PropisUploadUpgradeInfo,
} from '@/lib/izrada-propisa-types';
import type { LegalUIMessage } from '@/lib/ai-types';

const RAW_UPLOADS_BASE = path.join(process.cwd(), 'data', 'izrada-propisa');

function safeRevalidate(targetPath: string) {
  try {
    revalidatePath(targetPath);
  } catch {
    // Izvan Next.js HTTP zahtjeva (npr. CLI uvozna skripta) revalidatePath nije dostupan
  }
}

async function runGeminiOcrOnPdfBuffer(buffer: Buffer, fileName: string): Promise<string> {
  const { text } = await generateText({
    model: google('gemini-3.8-flash'),
    providerOptions: {
      google: {
        thinkingConfig: { thinkingLevel: 'low' },
      },
    },
    system:
      'Ti si precizni pravni OCR sustav za hrvatske službene dokumente (mišljenja ministarstava, UZZ-a, zapisnike i nacrte propisa). Prepiši vjerno cjeloviti tekst dokumenta uključujući zaglavlja, naziv tijela, KLASU, URBROJ, datum, naslove, sve jezične, nomotehničke i sadržajne primjedbe, članke i tablice. Vrati isključivo pročitani tekst bez ikakvog uvodnog komentara.',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: `Prepiši cjeloviti tekst ovog skeniranog dokumenta (${fileName}):` },
          { type: 'file', data: buffer.toString('base64'), mediaType: 'application/pdf' },
        ],
      },
    ],
  });
  return (text || '').trim();
}

function saveRawUploadForOcr(projectId: string, fileName: string, buffer: Buffer): string | undefined {
  try {
    const safeProj = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
    const dir = path.join(RAW_UPLOADS_BASE, safeProj, 'raw_uploads');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const safeName = `${Date.now()}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)}`;
    const fullPath = path.join(dir, safeName);
    fs.writeFileSync(fullPath, buffer);
    return fullPath;
  } catch {
    // Na Vercelu je filesystem read-only (EROFS) — tekst je već parsiran i pohranjen u Supabaseu
    return undefined;
  }
}

interface CandidateFileInput {
  fileName: string;
  buffer: Buffer;
  ext: string;
  requestedRole: 'auto' | PropisDocRole;
  izvorDatoteke: 'upload' | 'lokalna_mapa';
  lokalnaPutanja?: string;
  customSender?: string;
  customDate?: string;
  mtimeIso?: string;
  autoOcr: boolean;
}

async function processCandidateIntoWorkingList(
  projectId: string,
  candidate: CandidateFileInput,
  workingDocs: PropisDocument[],
  newlyAddedIds: Set<string>,
  results: {
    added: PropisDocument[];
    upgraded: PropisUploadUpgradeInfo[];
    skipped: PropisUploadSkipInfo[];
    errors: string[];
    ocrCount: number;
  }
) {
  const { fileName, buffer, ext, requestedRole, izvorDatoteke } = candidate;
  const sha256 = computeBufferSha256(buffer);
  const autoCls = classifyPropisFile(fileName, candidate.lokalnaPutanja || '');

  // 1. Brza deduplikacija PRIJE parsiranja / AI OCR-a (štedi tokene i vrijeme)
  const preCheck = findPreParseDuplicate(
    {
      fileName,
      ext,
      sizeBytes: buffer.length,
      sha256,
      suggestedSender: candidate.customSender || autoCls.sender,
    },
    workingDocs
  );

  if (preCheck.action === 'skip') {
    if (!preCheck.target.sha256) {
      preCheck.target.sha256 = sha256;
    }
    if (!preCheck.target.lokalnaPutanja && candidate.lokalnaPutanja) {
      preCheck.target.lokalnaPutanja = candidate.lokalnaPutanja;
    }
    results.skipped.push({
      fileName,
      matchedDocId: preCheck.target.id,
      matchedDocTitle: preCheck.target.prikazniNaziv,
      reason: preCheck.reason,
    });
    return;
  }

  let role: PropisDocRole =
    requestedRole === 'auto' ? autoCls.role : (requestedRole as PropisDocRole);

  const parsed = await parsePropisBufferLocally(buffer, fileName, role);

  let finalRawText = parsed.rawText;
  let finalNeedsOcr = parsed.needsOcr;
  let finalIzvorTeksta: PropisDocument['izvorTeksta'] = 'lokalni_parser';
  let finalParsedDraft = parsed.parsedDraft;

  // 2. Automatski AI OCR za skenirane PDF-ove ili mojibake PDF-ove (radi i na Vercelu!)
  if (parsed.needsOcr && ext === 'pdf' && candidate.autoOcr) {
    try {
      const ocrText = await runGeminiOcrOnPdfBuffer(buffer, fileName);
      if (ocrText.length >= 20) {
        finalRawText = ocrText;
        finalNeedsOcr = false;
        finalIzvorTeksta = 'rucni_ai_ocr';
        results.ocrCount += 1;
      }
    } catch (ocrErr: any) {
      results.errors.push(
        `${fileName}: automatski AI OCR nije uspio (${ocrErr?.message || 'nepoznata greška'}) — dokument je spremljen pa možete naknadno pokrenuti AI OCR.`
      );
    }
  }

  // 3. Naknadna korekcija uloge, pošiljatelja i datuma iz pročitanog teksta
  const detectedSender =
    candidate.customSender ||
    autoCls.sender ||
    (role === 'misljenje'
      ? detectSenderFromText(`${fileName}\n${finalRawText.slice(0, 1800)}`).label
      : undefined);

  if (
    requestedRole === 'auto' &&
    role === 'misljenje' &&
    (/tablica\s+sa\s+zaprimljenim\s+primjedbama/i.test(finalRawText.slice(0, 450)) ||
      (/mi[šs]ljenje,\s*\*?tra[žz]i\s+se/i.test(finalRawText.slice(0, 900)) &&
        /ured\s+za\s+zakonodavstvo/i.test(finalRawText.slice(0, 900))))
  ) {
    role = 'popratni_akt';
  }

  if ((role === 'aktualni_nacrt' || role === 'prethodna_verzija') && !finalParsedDraft && finalRawText) {
    const draftCand = parseNormativeDraft(finalRawText);
    if (draftCand.clanci.length > 0 || draftCand.preambula.length > 0) {
      finalParsedDraft = draftCand;
    }
  }

  const detectedDate =
    candidate.customDate ||
    autoCls.date ||
    extractDateFromFileName(fileName) ||
    extractDateFromDocumentText(finalRawText) ||
    candidate.mtimeIso;

  // 4. Post-parse deduplikacija (egzaktni tekst, cross-format akt ili nadogradnja oštećenog/praznog zapisa)
  const postCheck = findPostParseDuplicate(
    {
      fileName,
      ext,
      sizeBytes: buffer.length,
      sha256,
      role,
      sender: detectedSender,
      date: detectedDate,
      rawText: finalRawText,
      needsOcr: finalNeedsOcr,
    },
    workingDocs
  );

  if (postCheck.action === 'skip') {
    if (!postCheck.target.sha256 && postCheck.target.ekstenzija === ext && postCheck.target.velicinaBajta === buffer.length) {
      postCheck.target.sha256 = sha256;
    }
    results.skipped.push({
      fileName,
      matchedDocId: postCheck.target.id,
      matchedDocTitle: postCheck.target.prikazniNaziv,
      reason: postCheck.reason,
    });
    return;
  }

  let savedRawPath = candidate.lokalnaPutanja;
  if (!savedRawPath && (finalNeedsOcr || ext === 'docx')) {
    savedRawPath = saveRawUploadForOcr(projectId, fileName, buffer);
  }

  const roleMeta = PROPIS_DOC_ROLE_MAP[role];
  const now = new Date().toISOString();

  if (postCheck.action === 'upgrade') {
    const targetIdx = workingDocs.findIndex((d) => d.id === postCheck.target.id);
    if (targetIdx >= 0) {
      const existingTarget = workingDocs[targetIdx];
      const updatedDoc: PropisDocument = {
        ...existingTarget,
        uloga: role,
        posiljatelj: detectedSender || existingTarget.posiljatelj,
        datumVerzije: detectedDate || existingTarget.datumVerzije,
        velicinaBajta: buffer.length,
        sha256,
        lokalnaPutanja: savedRawPath || existingTarget.lokalnaPutanja,
        izvorTeksta: finalIzvorTeksta,
        needsOcr: finalNeedsOcr,
        includeInAiContext: roleMeta.defaultInAiContext && !finalNeedsOcr,
        rawText: finalRawText,
        htmlTablesCount: parsed.htmlTablesCount,
        parsedDraft: finalParsedDraft,
        excelSheets: parsed.excelSheets,
        updatedAt: now,
      };
      workingDocs[targetIdx] = updatedDoc;
      results.upgraded.push({
        fileName,
        updatedDocId: updatedDoc.id,
        updatedDocTitle: updatedDoc.prikazniNaziv,
        reason: postCheck.reason,
      });
      return;
    }
  }

  const created: PropisDocument = {
    id: crypto.randomUUID(),
    projectId,
    naziv: fileName,
    prikazniNaziv: fileName.replace(/\.[^.]+$/, ''),
    uloga: role,
    posiljatelj: detectedSender,
    datumVerzije: detectedDate,
    ekstenzija: ext,
    velicinaBajta: buffer.length,
    sha256,
    izvorDatoteke,
    lokalnaPutanja: savedRawPath,
    izvorTeksta: finalIzvorTeksta,
    needsOcr: finalNeedsOcr,
    includeInAiContext: roleMeta.defaultInAiContext && !finalNeedsOcr,
    rawText: finalRawText,
    htmlTablesCount: parsed.htmlTablesCount,
    parsedDraft: finalParsedDraft,
    excelSheets: parsed.excelSheets,
    createdAt: now,
    updatedAt: now,
  };

  workingDocs.unshift(created);
  newlyAddedIds.add(created.id);
  results.added.push(created);
}

export async function listProjectsAction() {
  return listPropisProjectSummaries();
}

export async function createPropisProjectAction(input: {
  naziv: string;
  puniNazivAkta: string;
  vrstaAkta: PropisVrstaAkta;
  maticniPropisi: string[];
  pravnoPodrucje?: string;
  fazaPostupka?: PropisFazaPostupka;
  klasa?: string;
  urbroj?: string;
  strucniNositelj?: string;
  referentnaMapa?: string;
  opis?: string;
}) {
  if (!input.naziv?.trim()) {
    return { error: 'Naziv projekta je obavezan.' };
  }
  try {
    const project = await createPropisProject(input);
    safeRevalidate('/izrada-propisa');
    return { success: true, project };
  } catch (err: any) {
    return { error: err?.message || 'Greška pri kreiranju projekta.' };
  }
}

export async function updatePropisProjectAction(
  projectId: string,
  patch: {
    naziv?: string;
    puniNazivAkta?: string;
    vrstaAkta?: PropisVrstaAkta;
    maticniPropisi?: string[];
    pravnoPodrucje?: string;
    fazaPostupka?: PropisFazaPostupka;
    klasa?: string;
    urbroj?: string;
    strucniNositelj?: string;
    referentnaMapa?: string;
    opis?: string;
  }
) {
  const existing = await getPropisProject(projectId);
  if (!existing) return { error: 'Projekt nije pronađen.' };
  const updated = await savePropisProject({
    ...existing,
    ...patch,
    id: existing.id,
  });
  safeRevalidate('/izrada-propisa');
  safeRevalidate(`/izrada-propisa/${projectId}`);
  return { success: true, project: updated };
}

export async function deletePropisProjectAction(projectId: string) {
  const ok = await deletePropisProject(projectId);
  if (!ok) return { error: 'Projekt nije pronađen.' };
  safeRevalidate('/izrada-propisa');
  return { success: true };
}

/**
 * Višestruki upload dokumenata s pametnom deduplikacijom, automatskim prepoznavanjem zadnjih verzija
 * svih serija dokumenata, lokalnim parsiranjem i automatskim in-memory AI OCR-om za skenirane/oštećene PDF-ove.
 */
export async function uploadPropisDocumentsAction(formData: FormData) {
  const projectId = String(formData.get('projectId') || '').trim();
  const requestedRoleRaw = String(formData.get('uloga') || 'auto').trim();
  const requestedRole = (requestedRoleRaw || 'auto') as 'auto' | PropisDocRole;
  const customSender = String(formData.get('posiljatelj') || '').trim() || undefined;
  const customDate = String(formData.get('datumVerzije') || '').trim() || undefined;
  const autoOcr = String(formData.get('autoOcr') ?? 'true') !== 'false';
  const files = formData.getAll('files') as File[];

  if (!projectId) return { error: 'Nedostaje ID projekta.' };
  if (!files || files.length === 0) return { error: 'Niste odabrali nijednu datoteku.' };

  const [project, existingDocs] = await Promise.all([
    getPropisProject(projectId),
    listPropisDocuments(projectId),
  ]);

  const workingDocs = [...existingDocs];
  const newlyAddedIds = new Set<string>();
  const results = {
    added: [] as PropisDocument[],
    upgraded: [] as PropisUploadUpgradeInfo[],
    skipped: [] as PropisUploadSkipInfo[],
    errors: [] as string[],
    ocrCount: 0,
  };

  for (const file of files) {
    try {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!SUPPORTED_PROPIS_EXTENSIONS.has(ext)) {
        results.errors.push(
          `${file.name}: nepodržan format (.${ext}). Podržani: .docx, .doc, .xlsx, .xls, .pdf, .txt`
        );
        continue;
      }

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const mtimeIso =
        file.lastModified && file.lastModified > 0
          ? new Date(file.lastModified).toISOString().slice(0, 10)
          : undefined;

      await processCandidateIntoWorkingList(
        projectId,
        {
          fileName: file.name,
          buffer,
          ext,
          requestedRole,
          izvorDatoteke: 'upload',
          customSender,
          customDate,
          mtimeIso,
          autoOcr,
        },
        workingDocs,
        newlyAddedIds,
        results
      );
    } catch (err: any) {
      results.errors.push(`${file.name}: ${err?.message || 'Greška pri parsiranju datoteke.'}`);
    }
  }

  const reconciled = reconcileProjectDocumentVersions(workingDocs, {
    projectVrstaAkta: project?.vrstaAkta,
    newlyAddedIds,
  });

  if (results.added.length > 0 || results.upgraded.length > 0 || results.skipped.length > 0) {
    await savePropisDocuments(projectId, reconciled.docs);
  }

  safeRevalidate('/izrada-propisa');
  safeRevalidate(`/izrada-propisa/${projectId}`);

  const docMap = new Map(reconciled.docs.map((d) => [d.id, d]));
  const resolvedMap = new Map<string, PropisDocument>();
  for (const d of results.added) {
    const item = docMap.get(d.id) || d;
    resolvedMap.set(item.id, item);
  }
  for (const u of results.upgraded) {
    if (u.updatedDocId) {
      const item = docMap.get(u.updatedDocId);
      if (item) resolvedMap.set(item.id, item);
    }
  }
  for (const s of results.skipped) {
    if (s.matchedDocId) {
      const item = docMap.get(s.matchedDocId);
      if (item) resolvedMap.set(item.id, item);
    }
  }

  return {
    success:
      results.added.length > 0 || results.upgraded.length > 0 || results.skipped.length > 0,
    added: results.added.map((d) => docMap.get(d.id) || d),
    upgraded: results.upgraded,
    skipped: results.skipped,
    resolvedDocs: Array.from(resolvedMap.values()),
    allDocs: reconciled.docs,
    promotedIds: reconciled.promotedIds,
    demotedIds: reconciled.demotedIds,
    ocrCount: results.ocrCount,
    errors: results.errors,
  };
}

/**
 * Skenira lokalnu/OneDrive mapu projekta i vraća kategorizirani popis datoteka (0 AI troška).
 */
export async function scanProjectLocalFolderAction(
  projectId: string,
  overridePath?: string
): Promise<{
  folderPath: string;
  exists: boolean;
  entries: LocalFolderScanEntry[];
  error?: string;
}> {
  const project = await getPropisProject(projectId);
  if (!project) {
    return { folderPath: '', exists: false, entries: [], error: 'Projekt nije pronađen.' };
  }

  const targetPath = (overridePath ?? project.referentnaMapa ?? '').trim();
  if (!targetPath) {
    return {
      folderPath: '',
      exists: false,
      entries: [],
      error: 'Nije definirana referentna mapa za ovaj projekt.',
    };
  }

  if (process.env.VERCEL || !fs.existsSync(targetPath)) {
    return {
      folderPath: targetPath,
      exists: false,
      entries: [],
      error: process.env.VERCEL
        ? 'Izravno skeniranje lokalne OneDrive mape dostupno je kad aplikaciju pokrenete lokalno (localhost). Na web verziji (Vercel) jednostavno povucite datoteke u polje za prijenos — sve učitano automatski se sinkronizira preko baze na oba okruženja!'
        : `Mapa ne postoji ili nije dostupna na ovom računalu: ${targetPath}`,
    };
  }

  if (overridePath && overridePath.trim() && overridePath.trim() !== project.referentnaMapa) {
    await savePropisProject({ ...project, referentnaMapa: overridePath.trim() });
  }

  const existingDocs = await listPropisDocuments(projectId);
  const importedPaths = new Set(
    existingDocs
      .map((d) => d.lokalnaPutanja?.toLowerCase())
      .filter((p): p is string => Boolean(p))
  );

  const entries = scanLocalPropisFolder(targetPath, importedPaths, existingDocs);
  return {
    folderPath: targetPath,
    exists: true,
    entries,
  };
}

/**
 * Masovni lokalni uvoz odabranih datoteka iz OneDrive mape projekta s deduplikacijom,
 * verzioniranjem svih serija i opcijskim automatskim AI OCR-om za skenirane PDF-ove.
 */
export async function importFromLocalFolderAction(
  projectId: string,
  selections: Array<{
    fullPath: string;
    uloga: PropisDocRole | 'auto';
    posiljatelj?: string;
    datumVerzije?: string;
  }>,
  options?: { autoOcr?: boolean }
) {
  if (!projectId || !selections || selections.length === 0) {
    return { error: 'Niste odabrali nijednu datoteku za uvoz.' };
  }

  const autoOcr = options?.autoOcr ?? true;
  const [project, existingDocs] = await Promise.all([
    getPropisProject(projectId),
    listPropisDocuments(projectId),
  ]);

  const workingDocs = [...existingDocs];
  const newlyAddedIds = new Set<string>();
  const results = {
    added: [] as PropisDocument[],
    upgraded: [] as PropisUploadUpgradeInfo[],
    skipped: [] as PropisUploadSkipInfo[],
    errors: [] as string[],
    ocrCount: 0,
  };

  for (const sel of selections) {
    const fileName = path.basename(sel.fullPath);
    try {
      if (!fs.existsSync(sel.fullPath)) {
        results.errors.push(`${fileName}: datoteka više ne postoji na disku.`);
        continue;
      }

      const ext = (fileName.split('.').pop() || '').toLowerCase();
      if (!SUPPORTED_PROPIS_EXTENSIONS.has(ext)) {
        results.errors.push(`${fileName}: nepodržan format (.${ext}).`);
        continue;
      }

      const buffer = fs.readFileSync(sel.fullPath);
      const statMtime = (() => {
        try {
          return fs.statSync(sel.fullPath).mtime.toISOString().slice(0, 10);
        } catch {
          return undefined;
        }
      })();

      await processCandidateIntoWorkingList(
        projectId,
        {
          fileName,
          buffer,
          ext,
          requestedRole: sel.uloga || 'auto',
          izvorDatoteke: 'lokalna_mapa',
          lokalnaPutanja: sel.fullPath,
          customSender: sel.posiljatelj,
          customDate: sel.datumVerzije,
          mtimeIso: statMtime,
          autoOcr,
        },
        workingDocs,
        newlyAddedIds,
        results
      );
    } catch (err: any) {
      results.errors.push(`${fileName}: ${err?.message || 'Greška pri lokalnom parsiranju.'}`);
    }
  }

  const reconciled = reconcileProjectDocumentVersions(workingDocs, {
    projectVrstaAkta: project?.vrstaAkta,
    newlyAddedIds,
  });

  if (results.added.length > 0 || results.upgraded.length > 0 || results.skipped.length > 0) {
    await savePropisDocuments(projectId, reconciled.docs);
  }

  safeRevalidate('/izrada-propisa');
  safeRevalidate(`/izrada-propisa/${projectId}`);

  const docMap = new Map(reconciled.docs.map((d) => [d.id, d]));

  return {
    success: true,
    importedCount: results.added.length,
    upgradedCount: results.upgraded.length,
    skippedCount: results.skipped.length,
    ocrCount: results.ocrCount,
    imported: results.added.map((d) => docMap.get(d.id) || d),
    upgraded: results.upgraded,
    skipped: results.skipped,
    promotedIds: reconciled.promotedIds,
    demotedIds: reconciled.demotedIds,
    errors: results.errors,
  };
}

export async function updatePropisDocumentAction(
  projectId: string,
  docId: string,
  patch: {
    prikazniNaziv?: string;
    uloga?: PropisDocRole;
    posiljatelj?: string;
    datumVerzije?: string;
    includeInAiContext?: boolean;
    rawText?: string;
    biljeska?: string;
  }
) {
  const docs = await listPropisDocuments(projectId);
  const existing = docs.find((d) => d.id === docId);
  if (!existing) return { error: 'Dokument nije pronađen.' };

  const nextRole = patch.uloga ?? existing.uloga;
  const nextText = patch.rawText ?? existing.rawText;
  const textEdited = patch.rawText !== undefined && patch.rawText !== existing.rawText;

  let parsedDraft = existing.parsedDraft;
  if (
    (nextRole === 'aktualni_nacrt' || nextRole === 'prethodna_verzija') &&
    (textEdited || !existing.parsedDraft || patch.uloga !== undefined)
  ) {
    const candidate = parseNormativeDraft(nextText);
    parsedDraft = candidate.clanci.length > 0 || candidate.preambula.length > 0 ? candidate : undefined;
  }

  const updated = await updatePropisDocument(projectId, docId, {
    ...patch,
    parsedDraft,
    izvorTeksta: textEdited ? 'rucno_uredeno' : existing.izvorTeksta,
    needsOcr: textEdited && nextText.trim().length > 50 ? false : existing.needsOcr,
  });

  safeRevalidate('/izrada-propisa');
  safeRevalidate(`/izrada-propisa/${projectId}`);
  return { success: true, doc: updated };
}

/**
 * Postavlja bilo koji dokument (tekst nacrta, tablicu primjedbi, FactSheet, podlogu, obrazloženje,
 * dopis, Excel tarife...) kao ZADNJU VERZIJU unutar njegove serije, a starije verzije prebacuje u arhivu.
 */
export async function setDocumentAsLatestVersionAction(projectId: string, docId: string) {
  const [project, docs] = await Promise.all([
    getPropisProject(projectId),
    listPropisDocuments(projectId),
  ]);
  const target = docs.find((d) => d.id === docId);
  if (!target) return { error: 'Dokument nije pronađen.' };

  const targetSeries = detectDocumentSeries(target, project?.vrstaAkta);
  const now = new Date().toISOString();

  const updatedList = docs.map((d) => {
    const s = detectDocumentSeries(d, project?.vrstaAkta);
    if (s.serijaId !== targetSeries.serijaId) return d;
    const isTarget = d.id === docId;
    return {
      ...d,
      uloga:
        targetSeries.serijaId === 'nacrt_propisa'
          ? ((isTarget ? 'aktualni_nacrt' : 'prethodna_verzija') as PropisDocRole)
          : d.uloga,
      rucnoZadnjaVerzija: isTarget,
      includeInAiContext: isTarget ? true : false,
      updatedAt: now,
    };
  });

  const reconciled = reconcileProjectDocumentVersions(updatedList, {
    projectVrstaAkta: project?.vrstaAkta,
  });
  await savePropisDocuments(projectId, reconciled.docs);
  safeRevalidate('/izrada-propisa');
  safeRevalidate(`/izrada-propisa/${projectId}`);

  return {
    success: true,
    doc: reconciled.docs.find((d) => d.id === docId),
    docs: reconciled.docs,
  };
}

export async function deletePropisDocumentAction(projectId: string, docId: string) {
  const ok = await deletePropisDocument(projectId, docId);
  if (!ok) return { error: 'Dokument nije pronađen.' };
  safeRevalidate('/izrada-propisa');
  safeRevalidate(`/izrada-propisa/${projectId}`);
  return { success: true };
}

/**
 * Opcionalni RUČNI AI OCR — ako je PDF na disku (lokalno), čita ga izravno; ako nije (Vercel),
 * vraća `needsFileReupload: true` kako bi klijent ponudio odabir PDF-a za in-memory AI OCR.
 */
export async function runManualOcrOnPropisDocAction(projectId: string, docId: string) {
  const docs = await listPropisDocuments(projectId);
  const doc = docs.find((d) => d.id === docId);
  if (!doc) return { error: 'Dokument nije pronađen.' };
  if (!doc.lokalnaPutanja || !fs.existsSync(doc.lokalnaPutanja)) {
    return {
      error:
        'Odaberite izvorni PDF s vašeg računala kako bi AI OCR odmah pročitao skenirani tekst.',
      needsFileReupload: true,
    };
  }

  try {
    const buffer = fs.readFileSync(doc.lokalnaPutanja);
    const clean = await runGeminiOcrOnPdfBuffer(buffer, doc.naziv);
    if (!clean) return { error: 'AI OCR nije uspio očitati tekst iz skena.' };

    const parsedDraft =
      doc.uloga === 'aktualni_nacrt' || doc.uloga === 'prethodna_verzija'
        ? parseNormativeDraft(clean)
        : doc.parsedDraft;
    const detectedSender =
      doc.posiljatelj ||
      (doc.uloga === 'misljenje' ? detectSenderFromText(clean.slice(0, 1800)).label : undefined);
    const detectedDate = doc.datumVerzije || extractDateFromDocumentText(clean);

    const updated = await updatePropisDocument(projectId, docId, {
      rawText: clean,
      izvorTeksta: 'rucni_ai_ocr',
      needsOcr: false,
      posiljatelj: detectedSender,
      datumVerzije: detectedDate,
      includeInAiContext: PROPIS_DOC_ROLE_MAP[doc.uloga].defaultInAiContext,
      parsedDraft,
    });

    safeRevalidate(`/izrada-propisa/${projectId}`);
    return { success: true, doc: updated };
  } catch (err: any) {
    return { error: err?.message || 'Greška pri AI OCR čitanju dokumenta.' };
  }
}

/**
 * In-memory AI OCR za već učitani skenirani PDF (radi 100% na Vercelu!):
 * korisnik ponovno odabere isti PDF s računala, server ga očita Gemini OCR-om i ažurira dokument u Supabaseu.
 */
export async function runManualOcrFromUploadAction(formData: FormData) {
  const projectId = String(formData.get('projectId') || '').trim();
  const docId = String(formData.get('docId') || '').trim();
  const file = formData.get('file') as File | null;

  if (!projectId || !docId) return { error: 'Nedostaje ID projekta ili dokumenta.' };
  if (!file) return { error: 'Niste odabrali PDF datoteku za AI OCR.' };

  const docs = await listPropisDocuments(projectId);
  const doc = docs.find((d) => d.id === docId);
  if (!doc) return { error: 'Dokument nije pronađen.' };

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length === 0) return { error: 'Odabrana PDF datoteka je prazna.' };

    const clean = await runGeminiOcrOnPdfBuffer(buffer, file.name || doc.naziv);
    if (!clean) return { error: 'AI OCR nije uspio očitati tekst iz skena.' };

    const parsedDraft =
      doc.uloga === 'aktualni_nacrt' || doc.uloga === 'prethodna_verzija'
        ? parseNormativeDraft(clean)
        : doc.parsedDraft;
    const detectedSender =
      doc.posiljatelj ||
      (doc.uloga === 'misljenje' ? detectSenderFromText(clean.slice(0, 1800)).label : undefined);
    const detectedDate = doc.datumVerzije || extractDateFromDocumentText(clean);

    const updated = await updatePropisDocument(projectId, docId, {
      rawText: clean,
      izvorTeksta: 'rucni_ai_ocr',
      needsOcr: false,
      posiljatelj: detectedSender,
      datumVerzije: detectedDate,
      includeInAiContext: PROPIS_DOC_ROLE_MAP[doc.uloga].defaultInAiContext,
      parsedDraft,
    });

    safeRevalidate(`/izrada-propisa/${projectId}`);
    return { success: true, doc: updated };
  } catch (err: any) {
    return { error: err?.message || 'Greška pri AI OCR čitanju poslane PDF datoteke.' };
  }
}

export async function getPropisChatHistoryAction(projectId: string): Promise<LegalUIMessage[]> {
  return readPropisChatHistory(projectId);
}

export async function savePropisChatHistoryAction(projectId: string, messages: LegalUIMessage[]) {
  try {
    await writePropisChatHistory(projectId, messages);
    return { success: true };
  } catch (err: any) {
    return { error: err?.message || 'Greška pri spremanju razgovora.' };
  }
}

export async function clearPropisChatHistoryAction(projectId: string) {
  await writePropisChatHistory(projectId, []);
  return { success: true };
}

/**
 * Lokalno (0 AI troška) otkriva datume i pošiljatelje, uklanja postojeće duplikate,
 * označava mojibake PDF-ove za AI OCR te automatski prepoznaje serije i zadnje verzije svih dokumenata.
 */
export async function syncVersionsAndDedupeAction(projectId: string) {
  const [project, docs] = await Promise.all([
    getPropisProject(projectId),
    listPropisDocuments(projectId),
  ]);

  const localMtimeByName = new Map<string, string>();
  if (!process.env.VERCEL && project?.referentnaMapa && fs.existsSync(project.referentnaMapa)) {
    try {
      const scanned = scanLocalPropisFolder(project.referentnaMapa, new Set());
      for (const s of scanned) {
        const key = s.fileName.toLowerCase();
        if (!localMtimeByName.has(key)) {
          localMtimeByName.set(key, s.modifiedAt.slice(0, 10));
        }
      }
    } catch {
      // Ignore fs errors
    }
  }

  let updatedDates = 0;
  let updatedRoles = 0;
  let updatedSenders = 0;
  let flaggedGarbled = 0;
  const now = new Date().toISOString();

  const enriched = docs.map((d) => {
    let nextNeedsOcr = d.needsOcr;
    let nextRawText = d.rawText;
    if (d.ekstenzija === 'pdf' && isGarbledPdfText(d.rawText || '')) {
      nextNeedsOcr = true;
      nextRawText = '';
      flaggedGarbled++;
    }

    let nextDate = d.datumVerzije;
    if (!nextDate) {
      const fromName = extractDateFromFileName(d.naziv) || extractDateFromFileName(d.prikazniNaziv);
      const fromText = extractDateFromDocumentText(nextRawText);
      const fromDisk = localMtimeByName.get(d.naziv.toLowerCase());
      const detected = fromName || fromText || fromDisk;
      if (detected) {
        nextDate = detected;
        updatedDates++;
      }
    }

    let nextRole = d.uloga;
    let nextParsedDraft = d.parsedDraft;
    if (
      d.uloga === 'misljenje' &&
      (/nakon\s+primjedbi\s+tdu.*np\s+uredbe/i.test(d.naziv) ||
        /tablica\s+sa\s+zaprimljenim\s+primjedbama/i.test(nextRawText.slice(0, 450)) ||
        (/mi[šs]ljenje,\s*\*?tra[žz]i\s+se/i.test(nextRawText.slice(0, 900)) &&
          /ured\s+za\s+zakonodavstvo/i.test(nextRawText.slice(0, 900))))
    ) {
      nextRole = /nakon\s+primjedbi/i.test(d.naziv) ? 'prethodna_verzija' : 'popratni_akt';
      if (nextRole === 'prethodna_verzija') {
        const candidate = parseNormativeDraft(nextRawText);
        if (candidate.clanci.length > 0) nextParsedDraft = candidate;
      }
      updatedRoles++;
    }

    // Za već uvezene dokumente kojima je datum pao na mtime ili je ranije krivo očitan iz "Veza:" linije,
    // ponovno provjeri točniji datum iz zaglavlja teksta
    const textDate = extractDateFromDocumentText(nextRawText);
    if (textDate && textDate !== nextDate && d.uloga === 'misljenje') {
      nextDate = textDate;
      updatedDates++;
    }

    let nextSender = nextRole === 'popratni_akt' && d.uloga === 'misljenje' ? undefined : d.posiljatelj;
    if (nextRole === 'misljenje' && !nextSender) {
      const s = detectSenderFromText(`${d.naziv}\n${nextRawText.slice(0, 1200)}`).label;
      if (s) {
        nextSender = s;
        updatedSenders++;
      }
    }

    if (
      nextDate !== d.datumVerzije ||
      nextRole !== d.uloga ||
      nextSender !== d.posiljatelj ||
      nextNeedsOcr !== d.needsOcr ||
      nextRawText !== d.rawText
    ) {
      return {
        ...d,
        datumVerzije: nextDate,
        uloga: nextRole,
        posiljatelj: nextSender,
        parsedDraft: nextParsedDraft,
        needsOcr: nextNeedsOcr,
        rawText: nextRawText,
        includeInAiContext: nextNeedsOcr ? false : d.includeInAiContext,
        updatedAt: now,
      };
    }
    return d;
  });

  const deduped = deduplicateExistingDocuments(enriched);
  const reconciled = reconcileProjectDocumentVersions(deduped.docs, {
    projectVrstaAkta: project?.vrstaAkta,
  });

  await savePropisDocuments(projectId, reconciled.docs);
  safeRevalidate('/izrada-propisa');
  safeRevalidate(`/izrada-propisa/${projectId}`);

  const latestCount = reconciled.docs.filter((d) => d.statusVerzije === 'zadnja').length;
  const olderCount = reconciled.docs.filter((d) => d.statusVerzije === 'starija').length;

  return {
    success: true,
    updatedDates,
    updatedRoles,
    updatedSenders,
    flaggedGarbled,
    removedDuplicatesCount: deduped.removedIds.length,
    latestCount,
    olderCount,
    docs: reconciled.docs,
  };
}

/**
 * Zadržano radi kompatibilnosti sa starijim pozivima iz sučelja.
 */
export async function backfillDocumentMetadataAction(projectId: string) {
  return syncVersionsAndDedupeAction(projectId);
}
