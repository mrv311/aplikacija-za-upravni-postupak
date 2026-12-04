import crypto from 'crypto';
import type {
  PropisDocRole,
  PropisDocument,
  PropisUploadSkipInfo,
  PropisVersionStatus,
  PropisVrstaAkta,
} from './izrada-propisa-types';

export function computeBufferSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Otkriva nečitljivi mojibake iz PDF-ova s oštećenom font/CMap tablicom (npr. CJK/Hangul/PUA blokovi
 * umjesto hrvatskih slova — čest slučaj kod nekih skenera i PDF pisača TDU-a).
 */
export function isGarbledPdfText(rawText: string): boolean {
  if (!rawText) return false;
  const nonWs = rawText.replace(/\s+/g, '');
  if (nonWs.length < 20) return false;

  const garbledMatches =
    nonWs.match(/[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uE000-\uF8FF\uF900-\uFAFF\uFFFD]/g) ||
    [];
  if (garbledMatches.length / nonWs.length >= 0.08) {
    return true;
  }

  if (nonWs.length >= 80) {
    const latinLetters = nonWs.match(/[a-zA-ZčćžšđČĆŽŠĐ]/g) || [];
    if (latinLetters.length / nonWs.length < 0.3) {
      return true;
    }
  }

  return false;
}

export function stripLeadingOrderNumber(fileName: string): string {
  return (fileName || '')
    .replace(/\.[^.]+$/, '')
    .replace(/^\s*\d+\s*[._-]*\s*/, '')
    .toLowerCase()
    .replace(/[_\s-]+/g, ' ')
    .trim();
}

export function normalizeTextForComparison(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9čćžšđ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifySeries(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function getOtherActSuffix(
  name: string,
  projectVrstaAkta?: PropisVrstaAkta
): { suffix: string; labelSuffix: string } {
  const hasPravilnik = /(?:^|[\s._-])pravilnik/i.test(name);
  const hasUredba = /(?:^|[\s._-])uredb/i.test(name);
  const hasZakon = /(?:^|[\s._-])zakon/i.test(name);

  if (projectVrstaAkta === 'Uredba') {
    if (hasPravilnik && !hasUredba) {
      return { suffix: ':pravilnik', labelSuffix: ' (Pravilnik)' };
    }
  } else if (projectVrstaAkta === 'Pravilnik') {
    if (hasUredba && !hasPravilnik) {
      return { suffix: ':uredba', labelSuffix: ' (Uredba)' };
    }
  } else if (!projectVrstaAkta && hasPravilnik && !hasUredba) {
    return { suffix: ':pravilnik', labelSuffix: ' (Pravilnik)' };
  }

  if (hasZakon && projectVrstaAkta && projectVrstaAkta !== 'Zakon' && !hasUredba && !hasPravilnik) {
    return { suffix: ':zakon', labelSuffix: ' (Zakon)' };
  }

  return { suffix: '', labelSuffix: '' };
}

export interface DetectedSeriesInfo {
  serijaId: string;
  serijaNaziv: string;
  isAuthoredSeries: boolean;
  coreAiContextByDefault: boolean;
  correctedRole?: PropisDocRole;
}

export function detectDocumentSeries(
  doc: Pick<PropisDocument, 'id' | 'naziv' | 'prikazniNaziv' | 'uloga' | 'posiljatelj' | 'rawText' | 'ekstenzija'>,
  projectVrstaAkta?: PropisVrstaAkta
): DetectedSeriesInfo {
  const name = `${doc.naziv || ''} ${doc.prikazniNaziv || ''}`.trim();
  const textHead = isGarbledPdfText(doc.rawText || '') ? '' : (doc.rawText || '').slice(0, 900);
  const actTag = getOtherActSuffix(name, projectVrstaAkta);

  // 0. Odlazni dopis našeg Ministarstva kojim se TRAŽI mišljenje UZZ-a (nije zaprimljeno mišljenje UZZ-a!)
  if (
    /mi[šs]ljenje,\s*\*?tra[žz]i\s+se/i.test(textHead) &&
    /ured\s+za\s+zakonodavstvo/i.test(textHead)
  ) {
    return {
      serijaId: `dopis_uzz${actTag.suffix}`,
      serijaNaziv: `Dopis za UZZ${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
      correctedRole: doc.uloga === 'misljenje' ? 'popratni_akt' : undefined,
    };
  }

  // 1. Tablica primjedbi i odgovora (hvata i 8.3 DOS naziv 2TABLI~1.DOC preko zaglavlja teksta!)
  if (
    /tablica\s+sa\s+zaprimljenim|tablica\s+primjedb/i.test(name) ||
    /tablica\s+sa\s+zaprimljenim\s+primjedbama/i.test(textHead)
  ) {
    return {
      serijaId: `tablica_primjedbi${actTag.suffix}`,
      serijaNaziv: `Tablica primjedbi i odgovora${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
      correctedRole: doc.uloga === 'misljenje' ? 'popratni_akt' : undefined,
    };
  }

  // 2. Tekst nacrta propisa
  if (doc.uloga === 'aktualni_nacrt' || doc.uloga === 'prethodna_verzija') {
    return {
      serijaId: 'nacrt_propisa',
      serijaNaziv: 'Tekst nacrta propisa',
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
    };
  }

  // 3. Obrazloženje skraćenog savjetovanja (prije općeg obrazloženja!)
  if (
    /skra[ćc]eno\s+savjetovanje|skra[ćc]enog\s+trajanja.*savjetovanja|za\s+skra[ćc]eno\s+e?-?savjetovanje/i.test(
      name
    )
  ) {
    return {
      serijaId: `obrazlozenje_skraceno${actTag.suffix}`,
      serijaNaziv: `Obrazloženje skraćenog savjetovanja${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
    };
  }

  // 4. Obrazloženje propisa
  if (/obrazlo[žz]enj/i.test(name)) {
    return {
      serijaId: `obrazlozenje${actTag.suffix}`,
      serijaNaziv: `Obrazloženje propisa${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
    };
  }

  // 5. FactSheet
  if (/factsheet|fact\s*sheet/i.test(name)) {
    return {
      serijaId: `factsheet${actTag.suffix}`,
      serijaNaziv: `FactSheet${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
    };
  }

  // 6. Podloga za kabinet / EK
  if (/(?:^|[\s._\d-])podloga(?=$|[\s._-])/i.test(name)) {
    return {
      serijaId: `podloga${actTag.suffix}`,
      serijaNaziv: `Podloga za kabinet${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
    };
  }

  // 7. Uvodno izlaganje
  if (/(?:^|[\s._-])uvodno(?=$|[\s._-])/i.test(name)) {
    return {
      serijaId: `uvodno_ek${actTag.suffix}`,
      serijaNaziv: `Uvodno izlaganje${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }

  // 8. Odgovori na primjedbe konkretnom tijelu
  if (/odgovori\s+na\s+primjedbe|odgovor\s+ministarstvu|o[čc]itovanje\s+na\s+primjedbe/i.test(name)) {
    let targetBody = 'opce';
    let targetLabel = 'Opće';
    if (/uzz|zakonodavstv/i.test(name)) {
      targetBody = 'uzz';
      targetLabel = 'UZZ';
    } else if (/gospodarstv|mingo/i.test(name)) {
      targetBody = 'mingo';
      targetLabel = 'MINGO';
    } else if (/financij|mfin/i.test(name)) {
      targetBody = 'mfin';
      targetLabel = 'MFIN';
    }
    return {
      serijaId: `odgovori_tijelu:${targetBody}`,
      serijaNaziv: `Odgovori na primjedbe (${targetLabel})`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }

  // 9. Dopis za UZZ (isključuje skenirano zaprimljeno mišljenje UZZ-a)
  const looksLikeOpinion =
    doc.uloga === 'misljenje' || /mi[šs]ljenje|mi_ljenje/i.test(name);
  if (!looksLikeOpinion && (/dopis.*uzz|za\s+uzz/i.test(name))) {
    return {
      serijaId: `dopis_uzz${actTag.suffix}`,
      serijaNaziv: `Dopis za UZZ${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: true,
    };
  }

  // 10. Interni dopis za kabinet / ministricu
  if (!looksLikeOpinion && /interni\s+dopis|dopis\s+za\s+min/i.test(name)) {
    return {
      serijaId: `dopis_interni${actTag.suffix}`,
      serijaNaziv: `Interni dopis za kabinet${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }

  // 11. Popratni dopisi prema TDU
  if (!looksLikeOpinion && /(?:^|[\s._-])dopis(?=$|[\s._-])/i.test(name)) {
    return {
      serijaId: `dopis_tdu${actTag.suffix}`,
      serijaNaziv: `Popratni dopis TDU${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }

  // 12. Tablica promjena članaka
  if (/tablica\s+promjena/i.test(name)) {
    return {
      serijaId: `tablica_promjena${actTag.suffix}`,
      serijaNaziv: `Tablica promjena članaka${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }

  // 13. Analitički prikaz / izračun (Word/PDF)
  if (
    doc.uloga !== 'excel_tarife' &&
    /prikaz\s+realnog|izra[čc]un|usporedni\s+prikaz/i.test(name)
  ) {
    return {
      serijaId: `prikaz_izracun${actTag.suffix}`,
      serijaNaziv: `Analitički prikaz učinaka${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }

  // 14. PFU obrazac i Obrazac PP
  if (/(?:^|[\s._-])pfu(?=$|[\s._-])/i.test(name)) {
    return {
      serijaId: `obrazac_pfu${actTag.suffix}`,
      serijaNaziv: `PFU obrazac${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }
  if (/obrazac\s*pp(?=$|[\s._-])/i.test(name)) {
    return {
      serijaId: `obrazac_pp${actTag.suffix}`,
      serijaNaziv: `Obrazac prethodne procjene (PP)${actTag.labelSuffix}`,
      isAuthoredSeries: true,
      coreAiContextByDefault: false,
    };
  }

  // 15. Excel tarife i izračuni vs statistička podloga
  if (doc.uloga === 'excel_tarife') {
    if (/tarif|visina\s+naknade|prijedlog_nuv|izra[čc]un/i.test(name)) {
      return {
        serijaId: 'excel_tarife',
        serijaNaziv: 'Excel tarife i izračuni',
        isAuthoredSeries: true,
        coreAiContextByDefault: true,
      };
    }
    return {
      serijaId: 'excel_podloga',
      serijaNaziv: 'Statistička Excel podloga',
      isAuthoredSeries: false,
      coreAiContextByDefault: false,
    };
  }

  // 16. Ne-autorske kategorije
  if (doc.uloga === 'misljenje') {
    const senderSlug = doc.posiljatelj ? slugifySeries(doc.posiljatelj) : '';
    return {
      serijaId: `misljenje:${senderSlug || doc.id}`,
      serijaNaziv: 'Mišljenje tijela / dionika',
      isAuthoredSeries: false,
      coreAiContextByDefault: true,
    };
  }

  if (doc.uloga === 'zapisnik') {
    return {
      serijaId: `zapisnik:${doc.id}`,
      serijaNaziv: 'Zapisnik sjednice',
      isAuthoredSeries: false,
      coreAiContextByDefault: false,
    };
  }

  return {
    serijaId: `ostalo:${doc.id}`,
    serijaNaziv: 'Popratni / referentni akt',
    isAuthoredSeries: false,
    coreAiContextByDefault: false,
  };
}

export function getFinalityScore(naziv: string): number {
  const s = (naziv || '').toLowerCase();
  if (/(?:^|[\s._-])(?:final(?:no)?\s*2|kona[čc]no\s*2)(?=$|[\s._\d-])/.test(s)) {
    return 45;
  }
  if (/(?:^|[\s._-])(?:final(?:no)?|kona[čc]n[oa]|zadnje|[čc]isto)(?=$|[\s._\d-])/.test(s)) {
    return 35;
  }
  if (
    /(?:^|[\s._-])(?:novo|korekcij[ae]?|ek|vgb|gm)(?=$|[\s._\d-])|\(00\d+\)/.test(s)
  ) {
    return 22;
  }
  if (/(?:^|[\s._-])(?:dino|dm|vi[šs]nja|jadranka|radn[aoi])(?=$|[\s._\d-])/.test(s)) {
    return 10;
  }
  return 15;
}

function isReadableDoc(doc: PropisDocument): boolean {
  return !doc.needsOcr && !isGarbledPdfText(doc.rawText || '') && (doc.rawText || '').trim().length >= 30;
}

function isSubstantiveDraft(doc: PropisDocument): boolean {
  const clanciCount = doc.parsedDraft?.clanci?.length || 0;
  return clanciCount >= 5 || (doc.rawText || '').length >= 10000;
}

function isPlaceholderDraft(doc: PropisDocument): boolean {
  return isSubstantiveDraft(doc) === false && (doc.uloga === 'aktualni_nacrt' || doc.uloga === 'prethodna_verzija');
}

function extPriority(ext: string): number {
  const e = (ext || '').toLowerCase();
  if (e === 'docx' || e === 'xlsx') return 3;
  if (e === 'doc' || e === 'xls') return 2;
  if (e === 'pdf') return 1;
  return 0;
}

/**
 * Uspoređuje dvije verzije unutar iste serije (manji povratni broj = novija/jača verzija).
 */
export function compareVersionsDesc(a: PropisDocument, b: PropisDocument): number {
  // 1. Čitljivi dokument ima prednost pred praznim skenom / mojibake tekstom
  const aRead = isReadableDoc(a) ? 1 : 0;
  const bRead = isReadableDoc(b) ? 1 : 0;
  if (aRead !== bRead) return bRead - aRead;

  // 2. Za nacrte propisa: cjeloviti nacrt uvijek pobjeđuje parcijalni izvadak od 1-2 članka
  if (
    a.serijaId === 'nacrt_propisa' ||
    b.serijaId === 'nacrt_propisa' ||
    a.uloga === 'aktualni_nacrt' ||
    a.uloga === 'prethodna_verzija'
  ) {
    const aFull = isSubstantiveDraft(a) ? 1 : 0;
    const bFull = isSubstantiveDraft(b) ? 1 : 0;
    if (aFull !== bFull) return bFull - aFull;
  }

  // 3. Ručno označena zadnja verzija korisnika uvijek ima prednost
  // (za novododane datoteke reconcileProjectDocumentVersions prethodno čisti zastarjelu ručnu oznaku ako je nova datoteka prirodno novija)
  const dateA = a.datumVerzije || a.createdAt.slice(0, 10) || '0000-00-00';
  const dateB = b.datumVerzije || b.createdAt.slice(0, 10) || '0000-00-00';

  if (Boolean(a.rucnoZadnjaVerzija) !== Boolean(b.rucnoZadnjaVerzija)) {
    return a.rucnoZadnjaVerzija ? -1 : 1;
  }

  // 4. Datum verzije (YYYY-MM-DD) silazno
  if (dateA !== dateB) {
    return dateB.localeCompare(dateA);
  }

  // 5. Stupanj finalnosti iz naziva datoteke (_FINAL > _EK > bez sufiksa > _dino)
  const finA = getFinalityScore(a.naziv);
  const finB = getFinalityScore(b.naziv);
  if (finA !== finB) {
    return finB - finA;
  }

  // 6. Preferiraj uređivi Word/Excel format (.docx/.xlsx) pri jednakom datumu i finalnosti
  const extA = extPriority(a.ekstenzija);
  const extB = extPriority(b.ekstenzija);
  if (extA !== extB) {
    return extB - extA;
  }

  // 7. Vrijeme dodavanja u sustav silazno
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

function diffDaysIso(newerIso: string, olderIso: string): number {
  const t1 = Date.parse(newerIso);
  const t2 = Date.parse(olderIso);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 0;
  return Math.round((t1 - t2) / (1000 * 60 * 60 * 24));
}

export function reconcileProjectDocumentVersions(
  docs: PropisDocument[],
  options?: {
    projectVrstaAkta?: PropisVrstaAkta;
    newlyAddedIds?: Set<string>;
    preserveManualAiToggleDocId?: string;
  }
): {
  docs: PropisDocument[];
  promotedIds: string[];
  demotedIds: string[];
} {
  const now = new Date().toISOString();
  const newlyAddedIds = options?.newlyAddedIds;
  const preserveId = options?.preserveManualAiToggleDocId;
  const promotedIds: string[] = [];
  const demotedIds: string[] = [];

  // 1. Pripremi kopije s detektiranom serijom i ispravljenom ulogom (ako je tablica upala u mišljenja)
  const working: PropisDocument[] = docs.map((d) => {
    const info = detectDocumentSeries(d, options?.projectVrstaAkta);
    const nextRole = info.correctedRole || d.uloga;
    return {
      ...d,
      uloga: nextRole,
      serijaId: info.serijaId,
      serijaNaziv: info.serijaNaziv,
    };
  });

  // 2. Grupiraj autorske serije
  const authoredGroups = new Map<string, PropisDocument[]>();
  const opinionBySender = new Map<string, PropisDocument[]>();

  for (const d of working) {
    const info = detectDocumentSeries(d, options?.projectVrstaAkta);
    if (info.isAuthoredSeries && d.serijaId) {
      const list = authoredGroups.get(d.serijaId) || [];
      list.push(d);
      authoredGroups.set(d.serijaId, list);
    } else if (d.uloga === 'misljenje' && d.posiljatelj) {
      const key = slugifySeries(d.posiljatelj);
      const list = opinionBySender.get(key) || [];
      list.push(d);
      opinionBySender.set(key, list);
    } else {
      d.statusVerzije = 'samostalni';
      d.brojVerzijaUSeriji = 1;
    }
  }

  // 3. Obradi svaku autorsku seriju
  for (const [serijaId, group] of authoredGroups.entries()) {
    group.sort(compareVersionsDesc);

    // Ako je novododani dokument pobjednik ili je noviji/finalniji od ručno označenog starog dokumenta,
    // očisti stari rucnoZadnjaVerzija kako automatika ne bi ostala zaglavljena na starom dokumentu
    if (newlyAddedIds && newlyAddedIds.size > 0) {
      const hasNewDoc = group.some((d) => newlyAddedIds.has(d.id));
      if (hasNewDoc) {
        const withoutManual = [...group]
          .map((d) => ({ ...d, rucnoZadnjaVerzija: undefined }))
          .sort(compareVersionsDesc);
        const naturalWinner = withoutManual[0];
        if (naturalWinner && newlyAddedIds.has(naturalWinner.id)) {
          for (const d of group) {
            if (d.id !== naturalWinner.id) d.rucnoZadnjaVerzija = undefined;
          }
          group.sort(compareVersionsDesc);
        }
      }
    }

    const winner = group[0];
    const anyWasInAi = group.some((d) => d.includeInAiContext);
    const seriesInfo = detectDocumentSeries(winner, options?.projectVrstaAkta);
    const total = group.length;

    for (let i = 0; i < group.length; i++) {
      const doc = group[i];
      const prevStatus: PropisVersionStatus | undefined = doc.statusVerzije;
      doc.brojVerzijaUSeriji = total;

      if (i === 0) {
        doc.statusVerzije = 'zadnja';
        if (serijaId === 'nacrt_propisa') {
          doc.uloga = 'aktualni_nacrt';
          doc.includeInAiContext = true;
        } else if (preserveId !== doc.id) {
          const readable = isReadableDoc(doc);
          const shouldEnableAi =
            readable &&
            (anyWasInAi ||
              (newlyAddedIds?.has(doc.id) && seriesInfo.coreAiContextByDefault) ||
              (total === 1 && doc.includeInAiContext));
          if (shouldEnableAi) {
            doc.includeInAiContext = true;
          }
        }
        if (prevStatus && prevStatus !== 'zadnja') {
          promotedIds.push(doc.id);
          doc.updatedAt = now;
        }
      } else {
        doc.statusVerzije = 'starija';
        if (serijaId === 'nacrt_propisa') {
          doc.uloga = 'prethodna_verzija';
        }
        if (preserveId !== doc.id) {
          doc.includeInAiContext = false;
        }
        if (prevStatus === 'zadnja') {
          demotedIds.push(doc.id);
          doc.updatedAt = now;
        }
      }
    }
  }

  // 4. Obradi mišljenja istog pošiljatelja: razdvoji aktualni ciklus (<= 45 dana) od starijih ciklusa (> 45 dana)
  for (const [, group] of opinionBySender.entries()) {
    if (group.length === 1) {
      group[0].statusVerzije = 'samostalni';
      group[0].brojVerzijaUSeriji = 1;
      continue;
    }

    group.sort(compareVersionsDesc);
    const maxDate = group
      .map((d) => d.datumVerzije)
      .filter((x): x is string => Boolean(x))
      .sort()
      .pop();

    const total = group.length;
    for (let i = 0; i < group.length; i++) {
      const doc = group[i];
      doc.brojVerzijaUSeriji = total;
      const docDate = doc.datumVerzije;
      const isOldCycle = Boolean(maxDate && docDate && diffDaysIso(maxDate, docDate) > 45);

      if (isOldCycle) {
        doc.statusVerzije = 'starija';
        doc.serijaNaziv = 'Mišljenje — raniji ciklus';
        if (preserveId !== doc.id) {
          doc.includeInAiContext = false;
        }
      } else if (i === 0) {
        doc.statusVerzije = 'zadnja';
      } else {
        // Dopuna / ranije očitovanje unutar istog ciklusa (npr. 13.11., 17.11., 25.11.) ostaje aktivno!
        doc.statusVerzije = 'samostalni';
      }
    }
  }

  return { docs: working, promotedIds, demotedIds };
}

// ============================================================================
// DETEKCIJA DUPLIKATA I NADOGRADNJE POSTOJEĆIH ZAPISA
// ============================================================================

export type PreParseDuplicateMatch =
  | { action: 'skip'; target: PropisDocument; reason: PropisUploadSkipInfo['reason'] }
  | { action: 'needs_upgrade'; target: PropisDocument }
  | { action: 'none' };

export type PostParseDuplicateMatch =
  | { action: 'skip'; target: PropisDocument; reason: PropisUploadSkipInfo['reason'] }
  | { action: 'upgrade'; target: PropisDocument; reason: string }
  | { action: 'none' };

function isWeakExistingDoc(doc: PropisDocument): boolean {
  return Boolean(
    doc.needsOcr ||
      isGarbledPdfText(doc.rawText || '') ||
      (doc.rawText || '').trim().length < 50
  );
}

function namesShareCore(a: string, b: string): boolean {
  const na = stripLeadingOrderNumber(a);
  const nb = stripLeadingOrderNumber(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 6 && nb.length >= 6 && (na.includes(nb) || nb.includes(na))) return true;
  return false;
}

export function findPreParseDuplicate(
  candidate: {
    fileName: string;
    ext: string;
    sizeBytes: number;
    sha256: string;
    suggestedSender?: string;
  },
  existingDocs: PropisDocument[]
): PreParseDuplicateMatch {
  // 1. Egzaktni binarni SHA-256 pogodak
  const shaMatch = existingDocs.find((d) => d.sha256 && d.sha256 === candidate.sha256);
  if (shaMatch) {
    if (isWeakExistingDoc(shaMatch)) {
      return { action: 'needs_upgrade', target: shaMatch };
    }
    return { action: 'skip', target: shaMatch, reason: 'identican_binarno' };
  }

  // 2. Identična veličina (> 4 KB) + ekstenzija + srodan naziv ili isti pošiljatelj
  if (candidate.sizeBytes > 4096) {
    const sizeExtMatches = existingDocs.filter(
      (d) =>
        d.velicinaBajta === candidate.sizeBytes &&
        d.ekstenzija.toLowerCase() === candidate.ext.toLowerCase()
    );
    for (const m of sizeExtMatches) {
      const sameSender =
        Boolean(candidate.suggestedSender) &&
        Boolean(m.posiljatelj) &&
        candidate.suggestedSender === m.posiljatelj;
      if (namesShareCore(candidate.fileName, m.naziv) || sameSender) {
        if (isWeakExistingDoc(m)) {
          return { action: 'needs_upgrade', target: m };
        }
        return { action: 'skip', target: m, reason: 'ista_velicina_i_naziv' };
      }
    }
  }

  return { action: 'none' };
}

function computeContainmentSimilarity(textA: string, textB: string): number {
  const a = normalizeTextForComparison(textA);
  const b = normalizeTextForComparison(textB);
  if (a.length < 200 || b.length < 200) return 0;

  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length / longer.length < 0.65) return 0;

  const shingleSize = 20;
  const longerShingles = new Set<string>();
  for (let i = 0; i <= longer.length - shingleSize; i += 6) {
    longerShingles.add(longer.slice(i, i + shingleSize));
  }
  if (longerShingles.size === 0) return 0;

  let hits = 0;
  let total = 0;
  for (let i = 0; i <= shorter.length - shingleSize; i += 6) {
    total++;
    if (longerShingles.has(shorter.slice(i, i + shingleSize))) hits++;
  }
  return total > 0 ? hits / total : 0;
}

export function findPostParseDuplicate(
  candidate: {
    fileName: string;
    ext: string;
    sizeBytes: number;
    sha256: string;
    role: PropisDocRole;
    sender?: string;
    date?: string;
    rawText: string;
    needsOcr: boolean;
  },
  existingDocs: PropisDocument[]
): PostParseDuplicateMatch {
  const candidateSeries = detectDocumentSeries({
    id: 'candidate',
    naziv: candidate.fileName,
    prikazniNaziv: candidate.fileName,
    uloga: candidate.role,
    posiljatelj: candidate.sender,
    rawText: candidate.rawText,
    ekstenzija: candidate.ext,
  });

  // 1. Provjeri postojeće slabe/nečitljive zapise koje ovaj dokument može nadograditi
  if (!candidate.needsOcr && candidate.rawText.trim().length >= 50) {
    const weakMatch = existingDocs.find(
      (d) =>
        isWeakExistingDoc(d) &&
        ((d.sha256 && d.sha256 === candidate.sha256) ||
          (candidate.sizeBytes > 4096 &&
            d.velicinaBajta === candidate.sizeBytes &&
            d.ekstenzija.toLowerCase() === candidate.ext.toLowerCase() &&
            (namesShareCore(candidate.fileName, d.naziv) ||
              (candidate.sender && d.posiljatelj === candidate.sender))) ||
          d.naziv.toLowerCase() === candidate.fileName.toLowerCase())
    );
    if (weakMatch) {
      return {
        action: 'upgrade',
        target: weakMatch,
        reason: isGarbledPdfText(weakMatch.rawText || '')
          ? 'Zamijenjen nečitljivi PDF tekst čistim AI OCR tekstom'
          : 'Dopunjen prazan sken s pročitanim tekstom',
      };
    }
  }

  const candNorm = normalizeTextForComparison(candidate.rawText);

  // 2. Egzaktni normalizirani tekstualni duplikat (za tekstove > 120 znakova)
  if (candNorm.length > 120) {
    for (const d of existingDocs) {
      if (isWeakExistingDoc(d)) continue;
      const existNorm = normalizeTextForComparison(d.rawText);
      if (existNorm === candNorm) {
        return { action: 'skip', target: d, reason: 'identican_tekst' };
      }
    }
  }

  // 3. Cross-format podudaranje za ne-autorske akte (npr. isti potpisani PDF vs .doc očitovanje)
  if (!candidateSeries.isAuthoredSeries && candNorm.length >= 200) {
    for (const d of existingDocs) {
      if (isWeakExistingDoc(d)) continue;
      if (d.ekstenzija.toLowerCase() === candidate.ext.toLowerCase()) continue;
      if (d.uloga !== candidate.role) continue;
      if (candidate.sender && d.posiljatelj && candidate.sender !== d.posiljatelj) continue;
      if (candidate.date && d.datumVerzije && Math.abs(diffDaysIso(candidate.date, d.datumVerzije)) > 2) {
        continue;
      }

      const sim = computeContainmentSimilarity(candidate.rawText, d.rawText);
      if (sim >= 0.88) {
        return { action: 'skip', target: d, reason: 'isti_akt_drugi_format' };
      }
    }
  }

  return { action: 'none' };
}

/**
 * Uklanja očite postojeće duplikate u bazi (isti SHA-256 ili ista veličina > 4 KB + ekstenzija + srodno ime/pošiljatelj),
 * čuvajući kvalitetniji/čitljiviji zapis s više teksta.
 */
export function deduplicateExistingDocuments(docs: PropisDocument[]): {
  docs: PropisDocument[];
  removedIds: string[];
} {
  const kept: PropisDocument[] = [];
  const removedIds: string[] = [];

  // Preferiraj čitljive dokumente s duljim tekstom i ranijim/čišćim zapisom
  const sorted = [...docs].sort((a, b) => {
    const aRead = isReadableDoc(a) ? 1 : 0;
    const bRead = isReadableDoc(b) ? 1 : 0;
    if (aRead !== bRead) return bRead - aRead;
    const lenDiff = (b.rawText || '').length - (a.rawText || '').length;
    if (lenDiff !== 0) return lenDiff;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  for (const doc of sorted) {
    const dup = kept.find((k) => {
      if (doc.sha256 && k.sha256 && doc.sha256 === k.sha256) return true;
      if (
        doc.velicinaBajta > 4096 &&
        doc.velicinaBajta === k.velicinaBajta &&
        doc.ekstenzija.toLowerCase() === k.ekstenzija.toLowerCase()
      ) {
        const sameSender = Boolean(doc.posiljatelj && k.posiljatelj && doc.posiljatelj === k.posiljatelj);
        if (namesShareCore(doc.naziv, k.naziv) || sameSender) return true;
      }
      return false;
    });

    if (dup) {
      removedIds.push(doc.id);
    } else {
      kept.push(doc);
    }
  }

  return { docs: kept, removedIds };
}
