import { google } from '@/lib/google';
import { generateText } from 'ai';

export interface AppealChecklistResult {
  aktivnoPobijanoRjesenje: string;
  procesneProvjere: string[];
  zalbeniNavodi: string[];
  formattedBlock: string;
}

const CHECKLIST_SYSTEM_PROMPT = `Ti si iskusni viši upravni savjetnik i pravni kontrolor za drugostupanjski upravni postupak (ZUP, ZFVG, ZOV, OPZ, ZUS).
Tvoj jedini zadatak u ovoj pripremnoj fazi jest da iz spisa i aktivne žalbe TAKSATIVNO I ISCRPNO popišeš SVAKI POJEDINI žalbeni navod i prigovor stranke, kako nijedan prigovor (ni glavni, ni podredni, ni procesni) ne bi ostao neodgovoren u obrazloženju rješenja (čl. 98. st. 5. i čl. 115. ZUP-a).

STROGA PRAVILA:
1. KRONOLOGIJA: Ako u spisu ima više rješenja (ranije poništenje, zamjensko rješenje po čl. 113. ZUP-a, dopuna spisa), jasno odredi koje je AKTIVNO pobijano prvostupanjsko rješenje i koji je dio žalbe još sporan (a koji je eventualno već uvažen zamjenskim rješenjem).
2. ISCRPNOST BEZ PRESKAKANJA: Popiši SVE zasebne žalbene prigovore stranke iz aktivne žalbe, uključujući:
   - svaki materijalnopravni prigovor (površina/obujam, tarifni razred/NKD, status obveznika/vlasništva/posjeda, oslobođenja/ruševina/nekorištenje, zastara, obračun iznosa, kamate, rokovi),
   - svaki procesni i podredni prigovor (nepotpuno utvrđeno činjenično stanje po čl. 8./49. ZUP-a, povreda prava stranke na izjašnjenje po čl. 51. ZUP-a, neprovođenje očevida/vještačenja, nejasno ili manjkavo obrazloženje po čl. 98. st. 5. ZUP-a, prigovor nenadležnosti, urednost dostave, punomoć, zahtjev za odgodu izvršenja, troškovi, prijedlog za obustavu ili prekid).
3. Svaku stavku napiši kratko, jasno i konkretno (1–2 rečenice) s oznakom poglavlja/točke žalbe ako postoji (npr. "Ad 2. / II.: ...").
4. Vrati ISKLJUČIVO valjani JSON objekt bez markdown ograda:
{
  "aktivnoPobijanoRjesenje": "KLASA, URBROJ, datum i kratki opis aktivnog pobijanog akta (te napomena ako je doneseno zamjensko rješenje)",
  "procesneProvjere": ["pravodobnost / dostava", "ovlaštena osoba / punomoć", "službene provjere po čl. 115. ZUP-a"],
  "zalbeniNavodi": [
    "1. ...",
    "2. ..."
  ]
}`;

function parseChecklistJson(raw: string): {
  aktivnoPobijanoRjesenje?: string;
  procesneProvjere?: string[];
  zalbeniNavodi?: string[];
} | null {
  const cleaned = (raw || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Pripremni brzi prolaz (~2s) koji prije pisanja nacrta rješenja iscrpno popisuje
 * SVAKI pojedini žalbeni navod i procesnu pretpostavku iz spisa — isti pregled
 * koji inače radi završna pravna revizija, ali pomaknut u prvu fazu kako nacrt
 * već u prvom prolazu ne bi zaboravio nijedan prigovor stranke.
 */
export async function extractAppealGroundsChecklist(params: {
  documentsContext: string;
  zalbaText?: string;
  predmetMetaText?: string;
  uputeSavjetnika?: string;
}): Promise<AppealChecklistResult | null> {
  const docs = (params.documentsContext || '').trim();
  const zalba = (params.zalbaText || '').trim();
  if (docs.length < 120 && zalba.length < 60) {
    return null;
  }

  try {
    const promptParts: string[] = [];
    if (params.predmetMetaText) {
      promptParts.push(`PODACI O PREDMETU:\n${params.predmetMetaText}`);
    }
    if (params.uputeSavjetnika) {
      promptParts.push(`UPUTE SAVJETNIKA:\n${params.uputeSavjetnika}`);
    }
    if (zalba) {
      promptParts.push(`AKTIVNA ŽALBA (IZVORNI TEKST):\n${zalba.slice(0, 22000)}`);
    }
    promptParts.push(`DOKUMENTI SPISA:\n${docs.slice(0, 32000)}`);

    const { text } = await generateText({
      model: google('gemini-3.8-flash'),
      system: CHECKLIST_SYSTEM_PROMPT,
      prompt: promptParts.join('\n\n'),
      abortSignal: AbortSignal.timeout(18000),
      providerOptions: {
        google: {
          thinkingConfig: {
            thinkingLevel: 'low',
          },
        },
      },
    });

    const parsed = parseChecklistJson(text);
    if (!parsed) return null;

    const aktivno = String(parsed.aktivnoPobijanoRjesenje || '').trim();
    const procesne = Array.isArray(parsed.procesneProvjere)
      ? parsed.procesneProvjere.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    const navodi = Array.isArray(parsed.zalbeniNavodi)
      ? parsed.zalbeniNavodi
          .map((s) => String(s || '').replace(/^\d+\.\s*/, '').trim())
          .filter(Boolean)
      : [];

    if (navodi.length === 0) return null;

    const lines: string[] = [];
    if (aktivno) {
      lines.push(`AKTIVNO POBIJANO RJEŠENJE / KRONOLOGIJA: ${aktivno}`);
    }
    if (procesne.length > 0) {
      lines.push(`PROCESNE PRETPOSTAVKE I ČL. 115. ZUP-a:\n${procesne.map((p) => `- ${p}`).join('\n')}`);
    }
    lines.push(
      `TAKSATIVNI POPIS SVIH ŽALBENIH NAVODA KOJE OBRAZLOŽENJE MORA OBRADITI (${navodi.length} stavki — NIJEDNA NE SMIJE OSTATI NEODGOVORENA):\n` +
        navodi.map((n, i) => `${i + 1}. ${n}`).join('\n')
    );

    return {
      aktivnoPobijanoRjesenje: aktivno,
      procesneProvjere: procesne,
      zalbeniNavodi: navodi,
      formattedBlock: lines.join('\n\n'),
    };
  } catch (err: any) {
    console.warn('extractAppealGroundsChecklist upozorenje (nastavljam bez kontrolne liste):', err?.message || err);
    return null;
  }
}
