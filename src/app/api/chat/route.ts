import { supabaseServer as supabase } from '@/lib/supabase-server';
import { google, GOOGLE_LEGAL_SAFETY_SETTINGS } from '@/lib/google';
import {
  streamText,
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  toUIMessageStream,
} from 'ai';
import {
  APPEAL_QUOTE_PLACEHOLDER,
  findDedicatedZalbaDoc,
  prepareVerbatimAppealQuote,
} from '@/lib/text-formatter';
import { createPlaceholderReplacingStream } from '@/lib/stream-utils';
import {
  searchKnowledge,
  buildRetrievalQuery,
  buildCaseRetrievalQuery,
  formatZakoni,
  formatPraksa,
  getFullPracticeTextByName,
} from '@/lib/rag';
import {
  type ChatDraftConfig,
  type LegalUIMessage,
  type PraksaFilterScope,
  type RagSourcesPayload,
  DRAFT_ISHOD_OPTIONS,
} from '@/lib/ai-types';
import {
  META_DOC_TYPE,
  CHAT_DOC_TYPE,
  SLUZBENICI_DOC_TYPE,
  decodeDocLabel,
  decodePredmetMetaUrl,
} from '@/lib/predmet-meta';
import {
  buildAuthenticAdvisorStructurePrompt,
  detectCompetentAdministrativeCourt,
} from '@/lib/advisor-blueprint';
import { extractAppealGroundsChecklist } from '@/lib/appeal-checklist';

export const maxDuration = 180;

const VALID_SCOPES = new Set<PraksaFilterScope>(['sve', 'nuv', 'vd', 'sudska', 'upravna']);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      messages,
      predmetId,
      modelPreference = 'flash',
      filterScope: rawScope = 'sve',
      draftConfig,
    } = body as {
      messages: LegalUIMessage[];
      predmetId?: string;
      modelPreference?: 'flash' | 'pro';
      filterScope?: PraksaFilterScope;
      draftConfig?: ChatDraftConfig;
    };

    const filterScope: PraksaFilterScope = VALID_SCOPES.has(rawScope) ? rawScope : 'sve';
    const aiModelName = modelPreference === 'pro' ? 'gemini-3.1-pro-preview' : 'gemini-3.8-flash';
    const modelMessages = await convertToModelMessages(messages);

    // =========================================================================
    // 1. GLOBALNI AI SAVJETNIK (nema predmetId)
    // =========================================================================
    if (!predmetId) {
      const queryText = buildRetrievalQuery(messages);

      const { zakoni, praksa, dostupniZakoni, dostupnaPraksa, extractedKeywords } =
        await searchKnowledge(queryText, {
          zakoniCount: 8,
          praksaCount: 6,
          filterScope,
        });

      let availableKnowledgeText = 'Dostupni propisi u bazi:\n';
      availableKnowledgeText += dostupniZakoni.map((n) => `- ${n}`).join('\n') + '\n';
      availableKnowledgeText += `\nBroj dostupnih odluka u praksi (aktivni filtar: ${filterScope}): ${dostupnaPraksa.length}\n`;
      if (dostupnaPraksa.length > 0) {
        availableKnowledgeText +=
          'Primjeri dostupnih odluka:\n' +
          dostupnaPraksa
            .slice(0, 40)
            .map((n) => `- ${n}`)
            .join('\n') +
          (dostupnaPraksa.length > 40 ? `\n... i još ${dostupnaPraksa.length - 40} odluka.` : '') +
          '\n';
      }

      const systemPrompt = `Ti si viši upravni savjetnik i stručnjak za upravno pravo Republike Hrvatske (posebice ZUP, ZUS, vodno gospodarstvo – naknadu za uređenje voda, vodni doprinos te srodne upravne postupke).

PRAVILA RADA I TERMINOLOGIJE:
1. Odgovaraj isključivo temeljem članaka propisa u <zakoni> i odluka u <praksa>. Ne izmišljaj članke, poslovne brojeve ni pravna shvaćanja koja nisu u izvorima.
2. STROGA PRAVNA TERMINOLOGIJA: U upravnom postupku tijela donose **rješenje** ili **zaključak** (nikada "presudu"). Izraz **presuda** koristi isključivo za odluke upravnih sudova i Visokog upravnog suda RH. Jasno razlikuj *odbacivanje žalbe* (čl. 114. ZUP-a – procesni nedostaci), *odbijanje žalbe* (čl. 116. ZUP-a – meritum) i *poništavanje/izmjenu rješenja* (čl. 117. ZUP-a).
3. POVEZIVANJE IZVORA: Kad odluka iz <praksa> citira određeni članak zakona, poveži ga s tekstom tog članka u <zakoni> i objasni kako se primjenjuje u upravnoj i sudskoj praksi.
4. PRECIZNO CITIRANJE: Svaku pravnu tvrdnju potkrijepi točnim citatom propisa (npr. *čl. 116. st. 1. Zakona o općem upravnom postupku*) te nazivom odluke iz baze (npr. *(Drugostupanjsko rješenje: [naziv])* ili *(Sudska presuda: [naziv])*). Ključne citate možeš istaknuti u Markdown blockquote (\`>\`).
5. FORMATIRANJE: Piši pregledno koristeći Markdown podnaslove (\`###\`), podebljane ključne pojmove (\`**...**\`) i grafičke oznake kako bi tekst bio čitljiv i spreman za kopiranje u službene akte.
6. Ne spominji korisniku interne XML oznake (\`<zakoni>\`, \`<praksa>\`, \`<sadrzaj_baze>\`). Ako u bazi nema izravnog odgovora na usko pitanje, jasno to napomeni i uputi koje propise/činjenice treba provjeriti.

<sadrzaj_baze>
${availableKnowledgeText}
</sadrzaj_baze>

<zakoni>
${formatZakoni(zakoni)}
</zakoni>

<praksa>
${formatPraksa(praksa)}
</praksa>`;

      const sourcesPayload: RagSourcesPayload = {
        zakoni,
        praksa,
        filterScope,
        modelName: aiModelName,
        extractedKeywords,
      };

      const stream = createUIMessageStream<LegalUIMessage>({
        execute: ({ writer }) => {
          writer.write({ type: 'start' });
          writer.write({
            type: 'data-sources',
            id: 'rag-sources',
            data: sourcesPayload,
          });

          const result = streamText({
            model: google(aiModelName),
            messages: modelMessages,
            system: systemPrompt,
            providerOptions: {
              google: {
                safetySettings: GOOGLE_LEGAL_SAFETY_SETTINGS,
              },
            },
            onFinish: ({ finishReason, rawFinishReason, usage }) => {
              if (finishReason !== 'stop') {
                console.warn('[API Chat] Non-stop finishReason (global):', {
                  aiModelName,
                  finishReason,
                  rawFinishReason,
                  usage,
                });
              }
            },
          });

          writer.merge(
            toUIMessageStream({
              stream: result.stream,
              sendStart: false,
              sendReasoning: true,
              messageMetadata: ({ part }) => {
                if (part.type === 'finish') {
                  return {
                    finishReason: part.finishReason,
                    rawFinishReason: part.rawFinishReason,
                  };
                }
                return undefined;
              },
              onError: (error) => (error instanceof Error ? error.message : String(error)),
            })
          );
        },
        onError: (error) => (error instanceof Error ? error.message : String(error)),
      });

      return createUIMessageStreamResponse({ stream });
    }

    // =========================================================================
    // 2. AI PANEL U KONKRETNOM PREDMETU (postoji predmetId)
    // =========================================================================
    const [{ data: predmet }, { data: dokumenti, error: dbError }] = await Promise.all([
      supabase
        .from('predmeti')
        .select('klasa, urbroj, stranka, status')
        .eq('id', predmetId)
        .maybeSingle(),
      supabase
        .from('dokumenti')
        .select('tip_dokumenta, storage_url, raw_text, id')
        .eq('predmet_id', predmetId),
    ]);

    if (dbError) {
      return Response.json({ error: 'Greška pri dohvaćanju dokumenata spisa.' }, { status: 500 });
    }

    const metaRow = (dokumenti || []).find((d: any) => d.tip_dokumenta === META_DOC_TYPE);
    const meta = metaRow ? decodePredmetMetaUrl(metaRow.storage_url) : {};
    const casePodrucje = meta.podrucje || 'NUV';
    const combinedNotes = [meta.napomena, meta.uputa_voditelja].filter(Boolean).join(' | ');

    const validDocs = (dokumenti || []).filter(
      (d: any) =>
        d.tip_dokumenta !== META_DOC_TYPE &&
        d.tip_dokumenta !== CHAT_DOC_TYPE &&
        d.tip_dokumenta !== SLUZBENICI_DOC_TYPE &&
        d.raw_text &&
        d.raw_text.trim().length > 0
    );

    const dedicatedZalbaDoc = findDedicatedZalbaDoc(validDocs);
    const zalbaDoc =
      dedicatedZalbaDoc ||
      validDocs.find((d: any) => {
        const docMeta = decodeDocLabel(d.tip_dokumenta);
        const v = (docMeta.vrsta || '').toLowerCase();
        if (v.includes('košulj') || v.includes('dopis')) return false;
        const n = (docMeta.izvorniNaziv || '').toLowerCase();
        const raw = (d.tip_dokumenta || '').toLowerCase();
        return v.includes('žalb') || n.includes('žalb') || raw.includes('žalb');
      });

    let documentsContext = '';
    if (validDocs.length > 0) {
      documentsContext = validDocs
        .map((doc: any, idx: number) => {
          const isZalba = zalbaDoc && doc.id === zalbaDoc.id;
          const headerTag = isZalba
            ? `=== DOKUMENT ${idx + 1} [IZVORNA ŽALBA ZA DOSLOVNO CITIRANJE]: ${doc.tip_dokumenta} ===`
            : `=== DOKUMENT ${idx + 1}: ${doc.tip_dokumenta} ===`;
          return `${headerTag}\n${doc.raw_text}\n`;
        })
        .join('\n');
    } else {
      documentsContext = 'U ovom predmetu još nema učitanih dokumenata s čitljivim tekstom.';
    }

    const predmetMetaText = predmet
      ? `KLASA: ${predmet.klasa || 'Nije upisana'} | URBROJ: ${predmet.urbroj || 'Nije upisan'} | STRANKA: ${predmet.stranka || 'Nije upisana'} | PODRUČJE: ${casePodrucje} | STATUS: ${predmet.status || '-'}${
          combinedNotes ? `\nNAPOMENA / UPUTA O PREDMETU: ${combinedNotes}` : ''
        }`
      : `Predmet ID: ${predmetId}`;

    const queryText = buildRetrievalQuery(messages);
    let zakoni: RagSourcesPayload['zakoni'] = [];
    let praksa: RagSourcesPayload['praksa'] = [];
    let extractedKeywords: string[] = [];
    const fullBlueprintSections: Array<{ title: string; text: string }> = [];

    const mappedPreferredIshod: 'Odbijena žalba' | 'Poništeno rješenje' | undefined =
      draftConfig?.ishod === 'ponistavanje_vracanje' || draftConfig?.ishod === 'usvajanje_izmjena'
        ? 'Poništeno rješenje'
        : draftConfig?.ishod === 'odbijanje' ||
          draftConfig?.ishod === 'odbacivanje_nepravodobna' ||
          draftConfig?.ishod === 'odbacivanje_nedopustena'
        ? 'Odbijena žalba'
        : undefined;

    const combinedNotesWithDraft = [combinedNotes, draftConfig?.uputeSavjetnika]
      .filter(Boolean)
      .join(' | ');

    const isDraftOrObrazlozenjeRequest =
      Boolean(draftConfig) ||
      /(?:nacrt|sastavi|napi[šs]i|pripremi)[\s\S]{0,60}(?:rje[šs]enj|obrazlo[žz]enj|akt|zaklju[čc]k)|drugostupanjsk[a-zčćžšđ]+\s+rje[šs]enj/i.test(
        queryText
      );

    let appealChecklistBlock = '';

    try {
      const semanticQuery = buildCaseRetrievalQuery(
        queryText,
        validDocs,
        combinedNotesWithDraft
      );
      // Paralelno pokreni hibridni RAG i pripremni popis SVIH žalbenih navoda (0 dodatnog čekanja!)
      const [ragRes, checklistRes] = await Promise.all([
        searchKnowledge(semanticQuery, {
          zakoniCount: 10,
          praksaCount: 8,
          extraTextForRefs: documentsContext.slice(0, 35000),
          filterScope,
          explicitKeywords: draftConfig?.customKeywords,
          napomena: combinedNotesWithDraft,
          casePodrucje,
          zalbaText: zalbaDoc?.raw_text || '',
          preferredIshod: mappedPreferredIshod,
          preferAdvisorDecisions: true,
        }),
        isDraftOrObrazlozenjeRequest && validDocs.length > 0
          ? extractAppealGroundsChecklist({
              documentsContext,
              zalbaText: zalbaDoc?.raw_text || '',
              predmetMetaText,
              uputeSavjetnika: combinedNotesWithDraft,
            })
          : Promise.resolve(null),
      ]);
      zakoni = ragRes.zakoni;
      praksa = ragRes.praksa;
      extractedKeywords = ragRes.extractedKeywords;
      appealChecklistBlock = checklistRes?.formattedBlock || '';

      // 1. Ako je savjetnik ručno odabrao konkretne odluke iz Baze prakse u Konfiguratoru nacrta,
      // dohvati njihov puni tekst (do 3 odluke).
      const pinnedNames = (draftConfig?.selectedPracticeNames || []).slice(0, 3);
      for (const name of pinnedNames) {
        const fullText = await getFullPracticeTextByName(name);
        if (fullText) {
          fullBlueprintSections.push({ title: name, text: fullText.slice(0, 8000) });
        }
      }

      // 2. Uvijek osiguraj barem jedno cjelovito drugostupanjsko rješenje savjetnika za autentičnu strukturu
      if (fullBlueprintSections.length === 0) {
        const topAdvisorDecision = praksa.find((p) => p.vrsta === 'Drugostupanjsko rješenje');
        if (topAdvisorDecision) {
          const fullText = await getFullPracticeTextByName(topAdvisorDecision.naziv_datoteke);
          if (fullText) {
            fullBlueprintSections.push({
              title: topAdvisorDecision.naziv_datoteke,
              text: fullText.slice(0, 7500),
            });
          }
        }
      }

      // 3. Dodaj i eventualno ručno priložene ogledne akte (učitani PDF/Word ili zalijepljeni tekst)
      for (const manualAct of draftConfig?.manualReferenceActs || []) {
        if (manualAct.content?.trim()) {
          fullBlueprintSections.push({
            title: `[Priloženi uzorak] ${manualAct.title}`,
            text: manualAct.content.slice(0, 8000),
          });
        }
      }
    } catch (ragError) {
      console.error('RAG Error u predmetu:', ragError);
    }

    const nadlezniSudHint = detectCompetentAdministrativeCourt(
      `${predmet?.stranka || ''}\n${documentsContext.slice(0, 2500)}`
    );
    const citirajCijeluZalbu = draftConfig?.citirajCijeluZalbu ?? true;
    const preparedAppealQuote = dedicatedZalbaDoc?.raw_text
      ? prepareVerbatimAppealQuote(dedicatedZalbaDoc.raw_text)
      : '';
    const useAppealPlaceholder = Boolean(
      isDraftOrObrazlozenjeRequest &&
        citirajCijeluZalbu &&
        preparedAppealQuote.length >= 40
    );
    const authenticStructurePrompt = buildAuthenticAdvisorStructurePrompt({
      citirajCijeluZalbu,
      nadlezniSudHint,
      podrucje: casePodrucje,
      useAppealPlaceholder,
    });

    const ishodOption = draftConfig?.ishod
      ? DRAFT_ISHOD_OPTIONS.find((o) => o.id === draftConfig.ishod)
      : undefined;

    const draftInstructionsBlock = draftConfig
      ? `\nPOSEBNE POSTAVKE SAVJETNIKA ZA OVAJ NACRT RJEŠENJA:
- Traženi ishod rješavanja: ${ishodOption ? `${ishodOption.title} (${ishodOption.zupClanak})` : 'Prema pravnoj ocjeni spisa'}
- Pravna uputa za ishod: ${ishodOption?.uputaZaAi || ''}
- Citiranje žalbe u obrazloženju: ${
          citirajCijeluZalbu && useAppealPlaceholder
            ? `Sustav automatski umeće doslovni tekst cjelokupne žalbe u navodnim znakovima („...“). Na mjestu citata žalbe napiši ISKLJUČIVO oznaku ${APPEAL_QUOTE_PLACEHOLDER} (čak i ako korisnička poruka traži doslovno citiranje) — NEMOJ ručno prepisivati tekst žalbe.`
            : citirajCijeluZalbu
            ? 'DOSLOVNO citiraj cjelokupni izvorni tekst žalbe od riječi do riječi u navodnim znakovima („...“), poštujući pravilo o izbjegavanju doslovnog prepisivanja dugačkih zakonskih i sudskih citata unutar žalbe'
            : 'Sažeto i vjerno prenesi sve žalbene navode'
        }${
          draftConfig.uputeSavjetnika?.trim()
            ? `\n- Dodatna uputa / fokus savjetnika: ${draftConfig.uputeSavjetnika.trim()}`
            : ''
        }\n`
      : '';

    const systemPrompt = `Ti si iskusni viši upravni savjetnik / sektorski savjetnik za drugostupanjski upravni postupak u Republici Hrvatskoj (Ministarstvo zaštite okoliša i zelene tranzicije).
Pomažeš pri analizi spisa, usporedbi sa sličnim predmetima iz Baze prakse, ocjeni žalbenih navoda i izradi nacrta drugostupanjskih rješenja.

PODACI O PREDMETU:
${predmetMetaText}
${extractedKeywords.length > 0 ? `PREPOZNATE KLJUČNE RIJEČI PREDMETA: ${extractedKeywords.join(', ')}` : ''}
${draftInstructionsBlock}
DOKUMENTI U SPISU (CJELOVITI TEKST SVIH ISPRAVA):
<spis>
${documentsContext}
</spis>

${
  appealChecklistBlock
    ? `\nOBVEZNA KONTROLNA LISTA SVIH ŽALBENIH NAVODA I PROCESNIH PITANJA (UNAPRIJED IZDVOJENA IZ SPISA — SVAKU POJEDINU STAVKU MORAŠ ARGUMENTIRANO OBRADITI U OBRAZLOŽENJU!):\n<obvezna_lista_zalbenih_navoda>\n${appealChecklistBlock}\n</obvezna_lista_zalbenih_navoda>\n`
    : ''
}
MJERODAVNI ČLANCI ZAKONA I PODZAKONSKIH PROPISA IZ BAZE:
<zakoni>
${formatZakoni(zakoni)}
</zakoni>

PRONAĐENI SLIČNI PREDMETI I SUDSKE PRESUDE IZ BAZE PRAKSE (filtar: ${filterScope}):
<praksa>
${formatPraksa(praksa)}
</praksa>
${
  fullBlueprintSections.length > 0
    ? `\nCJELOVITA OGLEDNA RJEŠENJA OVOG SAVJETNIKA ZA STRUKTURU, STIL I ARGUMENTACIJU:\n<ogledno_rjesenje>\n${fullBlueprintSections
        .map((b, i) => `=== OGLEDNI AKT #${i + 1}: ${b.title} ===\n${b.text}`)
        .join('\n\n')}\n</ogledno_rjesenje>\n`
    : ''
}

PRAVILA RADA I UPRAVNOG STILA:
1. AKTIVNO KORIŠTENJE BAZE PRAKSE I SUDSKIH PRESUDA: U <praksa> i <ogledno_rjesenje> nalaze se stvarna ranija drugostupanjska rješenja ovog savjetnika te presude upravnih sudova i Visokog upravnog suda RH pronađene prema ključnim riječima ovog predmeta. Uvijek se osloni na njihovu pravnu argumentaciju!
2. ČINJENIČNA TOČNOST: Utvrđuj činjenice isključivo iz <spis>. Ako neki podatak nedostaje u tekstu spisa, označi ga uglatim zagradama npr. \`[provjeriti datum dostave]\`.
3. STROGA ZUP TERMINOLOGIJA: Upravno tijelo donosi **rješenje** ili **zaključak** (nikada "presudu"). Pojam **presuda** rabi isključivo za odluke upravnih sudova / VUSRH.
4. KADA KORISNIK TRAŽI ANALIZU ILI USPOREDBU S PRAKSOM: Piši pregledno koristeći Markdown podnaslove (\`###\`) i grafičke točke te za svaki žalbeni navod poveži odredbu iz <zakoni> i konkretno rješenje/presudu iz <praksa>.
5. KADA KORISNIK TRAŽI NACRT RJEŠENJA (ILI KORISTI KONFIGURATOR NACRTA RJEŠENJA):
   - OBVEZA 100%-TNE OBRADE SVIH ŽALBENIH NAVODA: Ako je priložena <obvezna_lista_zalbenih_navoda>, u obrazloženju MORAŠ sustavno i argumentirano odgovoriti na SVAKU pojedinu numeriranu stavku s te liste (1., 2., 3., ... do zadnje — uključujući i podredne te procesne prigovore poput povrede čl. 51. ZUP-a, prijedloga za očevid, zastare, kamata, dostave ili troškova) uz pozivanje na <zakoni> i <praksa>, tako da u završnoj pravnoj reviziji ne ostane NIJEDAN propušten žalbeni navod!
   - Zatim STROGO I BEZ IZNIMKE napiši cjelovito rješenje u višegodišnjoj autentičnoj strukturi ovog savjetnika navedenoj ispod i prema uzoru iz <ogledno_rjesenje> — kao ČISTI TEKST bez Markdown zvjezdica (**) i bez naslova s ljestvama (###)${
     useAppealPlaceholder
       ? `, uz korištenje oznake ${APPEAL_QUOTE_PLACEHOLDER} za citat žalbe kako bi sustav automatski umetnuo puni doslovni citat u navodnim znakovima (nemoj ručno prepisivati žalbu čak ni ako to piše u korisničkoj poruci)`
       : ', s doslovnim citatom žalbe u navodnim znakovima'
   }! Ne spominji interne XML oznake (\`<spis>\`, \`<zakoni>\`, \`<praksa>\`, \`<ogledno_rjesenje>\`, \`<obvezna_lista_zalbenih_navoda>\`).
6. KADA KORISNIK TRAŽI DOSLOVNI CITAT ŽALBE (UNUTAR NACRTA ILI ZASEBNO):
   - Prepiši cjelovitu žalbu točno od prve do zadnje rečenice u STROGOM redoslijedu poglavlja i odlomaka kako ju je žalitelj napisao (I., II., III. / Ad 1.), Ad 2.) / 1., 2.), bez ikakvog premještanja poglavlja, spajanja nesusjednih odlomaka ili izmjena formulacija. Izostavi samo uredsko zaglavlje/memorandum na vrhu, pisarničke pečate/bar-kodove i brojeve stranica kako bi korisnik taj blok mogao izravno zalijepiti (copy-paste) u drugostupanjsko rješenje.

${authenticStructurePrompt}`;

    const sourcesPayload: RagSourcesPayload = {
      zakoni,
      praksa,
      filterScope,
      modelName: aiModelName,
      extractedKeywords,
      pinnedPracticeTitles: fullBlueprintSections.map((b) => b.title),
    };

    const stream = createUIMessageStream<LegalUIMessage>({
      execute: ({ writer }) => {
        writer.write({ type: 'start' });
        writer.write({
          type: 'data-sources',
          id: 'rag-sources',
          data: sourcesPayload,
        });

        const result = streamText({
          model: google(aiModelName),
          messages: modelMessages,
          system: systemPrompt,
          providerOptions: {
            google: {
              safetySettings: GOOGLE_LEGAL_SAFETY_SETTINGS,
            },
          },
          onFinish: ({ finishReason, rawFinishReason, usage }) => {
            if (finishReason !== 'stop') {
              console.warn('[API Chat] Non-stop finishReason:', {
                predmetId,
                aiModelName,
                finishReason,
                rawFinishReason,
                usage,
              });
            }
          },
        });

        const outputStream = useAppealPlaceholder
          ? createPlaceholderReplacingStream(
              result.stream,
              APPEAL_QUOTE_PLACEHOLDER,
              preparedAppealQuote
            )
          : result.stream;

        writer.merge(
          toUIMessageStream({
            stream: outputStream,
            sendStart: false,
            sendReasoning: true,
            messageMetadata: ({ part }) => {
              if (part.type === 'finish') {
                return {
                  finishReason: part.finishReason,
                  rawFinishReason: part.rawFinishReason,
                  appealQuoteInjected: useAppealPlaceholder || undefined,
                };
              }
              return undefined;
            },
            onError: (error) => (error instanceof Error ? error.message : String(error)),
          })
        );
      },
      onError: (error) => (error instanceof Error ? error.message : String(error)),
    });

    return createUIMessageStreamResponse({ stream });
  } catch (error: any) {
    console.error('API Chat Error:', error);
    return Response.json({ error: error.message || 'Greška pri obradi.' }, { status: 500 });
  }
}
