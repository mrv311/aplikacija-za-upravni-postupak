import { supabaseServer as supabase } from '@/lib/supabase-server';
import { google } from '@/lib/google';
import { embed } from 'ai';
import {
  type PraksaFilterScope,
  type RagPraksaSource,
  type RagZakonSource,
  type ZakonIzvorTip,
  parsePraksaMetadata,
} from '@/lib/ai-types';
import { getPodrucjeMeta } from '@/lib/predmet-meta';

/**
 * VAŽNO:
 *  - `zakoni` koristi `vector(768)` -> `match_zakoni` RPC radi trenutno (~150ms).
 *  - `praksa` ima ~11.000 chunkova s `vector(3072)` (~135 MB TOAST vektora bez HNSW indeksa
 *    jer pgvector ograničava standardni vector indeks na 2000 dimenzija). Poziv `match_praksa`
 *    preko cijele tablice probija PostgREST statement timeout i vraća 0 rezultata.
 *  - Zato za `praksa` koristimo HIBRIDNI SUSTAV PRETRAGE:
 *      1) Automatsko prepoznavanje pravnih instituta i hrvatskih korijena riječi (stemova) iz spisa/upita
 *      2) Paralelna IDF pretraga po ključnim riječima i metapodacima predmeta (~200-400ms, bez čitanja TOAST vektora)
 *      3) Točni 3072-dimenzionalni vektorski (kosinusni) reranking nad top kandidatima po primarnom ključu (~350ms)
 */
const ZAKONI_DIM = 768;
const PRAKSA_DIM = 3072;

const EMBEDDING_MODEL = 'gemini-embedding-001';

// Kratice koje se često koriste u rješenjima i presudama
const KRATICE_ZAKONA: Record<string, RegExp> = {
  'Zakon o općem upravnom postupku': /\bZUP(?:-(?:a|u|om|em))?\b/i,
  'Zakon o upravnim sporovima': /\bZUS(?:-(?:a|u|om|em))?\b/i,
  'Zakon o sustavu državne uprave': /\bZSDU(?:-(?:a|u|om|em))?\b/i,
  'Zakon o pravu na pristup informacijama': /\bZPPI(?:-(?:a|u|om|em))?\b/i,
  'Zakon o vodama': /\bZOV(?:-(?:a|u|om|em))?\b/i,
  'Zakon o financiranju vodnoga gospodarstva': /\bZFVG(?:-(?:a|u|om|em))?\b/i,
  'Zakon o vodnim uslugama': /\bZVU(?:-(?:a|u|om|em))?\b/i,
  'Opći porezni zakon': /\bOPZ(?:-(?:a|u|om|em))?\b/i,
  'Zakon o upravnim pristojbama': /\bZUPP(?:-(?:a|u|om|em))?\b/i,
  'Zakon o gradnji': /\bZG(?:-(?:a|u|om|em))?\b/i,
  'Zakon o prostornom uređenju': /\bZPU(?:-(?:a|u|om|em))?\b/i,
  'Zakon o komunalnom gospodarstvu': /\bZKG(?:-(?:a|u|om|em))?\b/i,
  'Zakon o postupanju s nezakonito izgrađenim zgradama': /\bZPNIZ(?:-(?:a|u|om|em))?\b/i,
  'Pravilnik o načinu obračuna površine i obujma u projektima zgrada':
    /\bP-?POVR[ŠS]IN[A-ZČĆŽŠĐ]*\b|obra[čc]un[a-zčćžšđ]*\s+povr[šs]in[a-zčćžšđ]*\s+i\s+obujm[a-zčćžšđ]*/i,
  'Zakon o vlasništvu i drugim stvarnim pravima':
    /\bZV(?:-(?:a|u|om|em))?\b|\bZVDSP(?:-(?:a|u|om|em))?\b/i,
  'Zakon o zemljišnim knjigama': /\bZZK(?:-(?:a|u|om|em))?\b/i,
  'Zakon o obveznim odnosima': /\bZOO(?:-(?:a|u|om|em))?\b/i,
  'Ovršni zakon': /\bOZ(?:-(?:a|u|om|em))?\b/i,
  'Zakon o nasljeđivanju': /\bZN(?:-(?:a|u|om|em))?\b/i,
  'Uredba o visini naknade za uređenje voda': /\bU-?NUV(?:-(?:a|u|om|em))?\b/i,
  'Pravilnik o obračunu i naplati naknade za uređenje voda': /\bP-?NUV(?:-(?:a|u|om|em))?\b/i,
  'Uredba o visini vodnoga doprinosa': /\bU-?VD(?:-(?:a|u|om|em))?\b/i,
  'Pravilnik o obračunu i naplati vodnoga doprinosa': /\bP-?VD(?:-(?:a|u|om|em))?\b/i,
  'Uredba o visini naknade za zaštitu voda': /\bU-?NZZV(?:-(?:a|u|om|em))?\b/i,
  'Pravilnik o obračunu i naplati naknade za zaštitu voda': /\bP-?NZZV(?:-(?:a|u|om|em))?\b/i,
  'Uredba o visini naknade za korištenje voda': /\bU-?NKV(?:-(?:a|u|om|em))?\b/i,
  'Pravilnik o obračunu i naplati naknade za korištenje voda': /\bP-?NKV(?:-(?:a|u|om|em))?\b/i,
  'Uredba o uredskom poslovanju': /\bUUP(?:-(?:a|u|om|em))?\b/i,
  'Uredba o Tarifi upravnih pristojbi': /\bUTUP(?:-(?:a|u|om|em))?\b/i,
  'Jedinstvena metodološko-nomotehnička pravila za izradu akata koje donosi Hrvatski sabor':
    /\bJMNP(?:-(?:a|u|om|em))?\b|nomotehni[čc]k[a-zčćžšđ]+\s+pravil[a-zčćžšđ]*/i,
  'Zakon o instrumentima politike boljih propisa':
    /\bZIPBP(?:-(?:a|u|om|em))?\b|politik[a-zčćžšđ]+\s+boljih\s+propisa|procjen[a-zčćžšđ]+\s+u[čc]inaka\s+propisa/i,
  'Uredba o metodologiji i postupku provedbe instrumenata politike boljih propisa':
    /\bU-?MPBP(?:-(?:a|u|om|em))?\b|metodologij[a-zčćžšđ]+\s+i\s+postupk[a-zčćžšđ]+\s+provedbe\s+instrumenata/i,
  'Zakon o zračnom prometu':
    /\bZZP(?:-(?:a|u|om|em))?\b|zra[čc]n[a-zčćžšđ]+\s+promet[a-zčćžšđ]*|aerodrom[a-zčćžšđ]*|zra[čc]n[a-zčćžšđ]+\s+luk[a-zčćžšđ]*/i,
};

export type ZakonClanak = RagZakonSource;
export type PraksaIsjecak = RagPraksaSource;

export interface ExtractedKeyword {
  label: string;
  stem: string;
  weight: number;
}

/**
 * Katalog specifičnih pravnih instituta i čestih žalbenih razloga u upravnom postupku i vodnom gospodarstvu.
 */
const LEGAL_CONCEPT_PATTERNS: Array<{
  regex: RegExp;
  label: string;
  stem: string;
  weight: number;
}> = [
  { regex: /\bodvjetni[čć]k\w+\s+(?:djelatnost\w*|ured\w*|pisarnic\w*)/i, label: 'odvjetnička djelatnost', stem: 'odvjetničk%djelatnost', weight: 3.6 },
  { regex: /\btemeljn\w+\s+djelatnost\w*|\bnkd\b/i, label: 'temeljna djelatnost (NKD)', stem: 'temeljnoj djelatnosti', weight: 3.2 },
  { regex: /\bsuvlasni[čćkštv]\w*/i, label: 'suvlasništvo / solidarna obveza', stem: 'suvlasni', weight: 2.8 },
  { regex: /\bsolidarn\w+/i, label: 'solidarni obveznici', stem: 'solidarn', weight: 2.6 },
  { regex: /\bstamben\w+\s+prostor\w*|\bu\s+stanu\b|\bstan\s+površine/i, label: 'stambeni prostor', stem: 'stamben', weight: 2.3 },
  { regex: /\bspremi[šs]t\w*/i, label: 'spremište / pripadak', stem: 'spremišt', weight: 2.9 },
  { regex: /\btavan\w*/i, label: 'tavanski prostor', stem: 'tavan', weight: 2.9 },
  { regex: /\bgara[žz]\w*/i, label: 'garažni prostor', stem: 'garaž', weight: 2.8 },
  { regex: /\bpodrum\w*/i, label: 'podrumski prostor', stem: 'podrum', weight: 2.6 },
  { regex: /\botvoren\w+\s+prostor\w*|\botvoren\w+\s+građevin\w*/i, label: 'otvoreni prostor', stem: 'otvoreni prostor', weight: 2.7 },
  { regex: /\bo[čc]evidnik\w*/i, label: 'očevidnik komunalne naknade', stem: 'očevidnik', weight: 2.5 },
  { regex: /\bkomunaln\w+\s+naknad\w*/i, label: 'komunalna naknada', stem: 'komunaln', weight: 2.1 },
  { regex: /(?<![a-zčćžšđ])nedono[šs]enj[a-zčćžšđ]*\s+rje[šs]enj[a-zčćžšđ]*/i, label: 'nedonošenje rješenja u roku', stem: 'nedonošenj', weight: 3.5 },
  { regex: /(?<![a-zčćžšđ])[šs]utnj[a-zčćžšđ]+\s+(?:uprav[a-zčćžšđ]*|administracij[a-zčćžšđ]*)/i, label: 'šutnja uprave', stem: 'šutnj', weight: 3.6 },
  { regex: /(?<![a-zčćžšđ])zastar[a-zčćžšđ]+/i, label: 'zastara', stem: 'zastar', weight: 3.3 },
  { regex: /(?<![a-zčćžšđ])odbac[a-zčćžšđ]+|(?<![a-zčćžšđ])odba[čc]en[a-zčćžšđ]*/i, label: 'odbacivanje podneska / žalbe (čl. 114. ZUP)', stem: 'odbac', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])upravn[a-zčćžšđ]*\s+stvar[a-zčćžšđ]*/i, label: 'pojam upravne stvari (čl. 2. ZUP)', stem: 'upravna stvar', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])nepravodobn[a-zčćžšđ]+/i, label: 'nepravodobna žalba', stem: 'nepravodob', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])nedopu[šs]ten[a-zčćžšđ]+/i, label: 'nedopuštena žalba', stem: 'nedopušten', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])dostavnic[a-zčćžšđ]*|(?<![a-zčćžšđ])uredn[a-zčćžšđ]*\s+dostav[a-zčćžšđ]*/i, label: 'urednost dostave / dostavnica', stem: 'dostavnic', weight: 2.6 },
  { regex: /(?<![a-zčćžšđ])punomo[ćc][a-zčćžšđ]*|(?<![a-zčćžšđ])neovla[šs]ten[a-zčćžšđ]*\s+osob[a-zčćžšđ]*/i, label: 'punomoć / ovlaštena osoba', stem: 'punomoć', weight: 2.8 },
  { regex: /(?<![a-zčćžšđ])ispitn[a-zčćžšđ]*\s+postup[a-zčćžšđ]*/i, label: 'ispitni postupak (čl. 51. ZUP)', stem: 'ispitni postupak', weight: 2.4 },
  { regex: /(?<![a-zčćžšđ])o[čc]evid(?:a|om|u|e)?(?![a-zčćžšđ])/i, label: 'očevid na licu mjesta', stem: 'očevid', weight: 2.5 },
  { regex: /(?<![a-zčćžšđ])vje[šs]ta[čc][a-zčćžšđ]*/i, label: 'vještačenje', stem: 'vještač', weight: 2.8 },
  { regex: /(?<![a-zčćžšđ])kupoprodaj[a-zčćžšđ]*|(?<![a-zčćžšđ])promjen[a-zčćžšđ]*\s+vlasni[a-zčćžšđ]*/i, label: 'kupoprodaja / promjena vlasnika', stem: 'kupoprodaj', weight: 2.9 },
  { regex: /(?<![a-zčćžšđ])fiducij[a-zčćžšđ]*/i, label: 'fiducijarni prijenos vlasništva', stem: 'fiducij', weight: 3.5 },
  { regex: /(?<![a-zčćžšđ])povrat[a-zčćžšđ]*\s+u\s+prija[šs]nj[a-zčćžšđ]+\s+stanj[a-zčćžšđ]*/i, label: 'povrat u prijašnje stanje', stem: 'prijašnje stanje', weight: 3.4 },
  { regex: /(?<![a-zčćžšđ])prekid[a-zčćžšđ]*\s+postupk[a-zčćžšđ]*/i, label: 'prekid postupka', stem: 'prekid postupk', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])ugovor[a-zčćžšđ]*\s+o\s+zakup[a-zčćžšđ]*|(?<![a-zčćžšđ])zakupnik[a-zčćžšđ]*|(?<![a-zčćžšđ])najmoprim[a-zčćžšđ]*/i, label: 'ugovor o zakupu / najmu', stem: 'zakup', weight: 2.8 },
  { regex: /(?<![a-zčćžšđ])ste[čc]aj[a-zčćžšđ]*/i, label: 'stečajni postupak', stem: 'stečaj', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])likvidacij[a-zčćžšđ]*/i, label: 'likvidacija', stem: 'likvidacij', weight: 3.0 },
  { regex: /(?<![a-zčćžšđ])nasljed[a-zčćžšđ]*|(?<![a-zčćžšđ])ostavin[a-zčćžšđ]*|(?<![a-zčćžšđ])pravn[a-zčćžšđ]*\s+sljedni[a-zčćžšđ]*/i, label: 'nasljeđivanje / pravni slijednik', stem: 'nasljed', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])dr[žz]avn[a-zčćžšđ]*\s+nekretnin[a-zčćžšđ]*|prostornoga\s+uređenja,\s+graditeljstva\s+i\s+državne\s+imovine/i, label: 'državne nekretnine', stem: 'državne nekretnine', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])poljoprivredn[a-zčćžšđ]*\s+zemlji[šs]t[a-zčćžšđ]*/i, label: 'poljoprivredno zemljište', stem: 'poljoprivredn', weight: 3.0 },
  { regex: /(?<![a-zčćžšđ])ru[šs]ev(?:in|n)[a-zčćžšđ]*/i, label: 'ruševina / ruševno stanje', stem: 'rušev', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])neupotrebljiv[a-zčćžšđ]*|(?<![a-zčćžšđ])neuseljiv[a-zčćžšđ]*/i, label: 'neupotrebljivost / neuseljivost objekta', stem: 'neupotrebljiv', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])potres[a-zčćžšđ]*/i, label: 'oštećenje u potresu', stem: 'potres', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])ozakonjen[a-zčćžšđ]*|izvedenom\s+stanju/i, label: 'ozakonjenje / izvedeno stanje', stem: 'ozakonjen', weight: 2.9 },
  { regex: /(?<![a-zčćžšđ])pravomo[ćc]nost[a-zčćžšđ]*\s+građevinsk[a-zčćžšđ]+/i, label: 'pravomoćnost građevinske dozvole', stem: 'pravomoćnost', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])izmjen[a-zčćžšđ]*\s+i\s+dopun[a-zčćžšđ]*\s+građevinsk[a-zčćžšđ]*/i, label: 'izmjena građevinske dozvole', stem: 'izmjene i dopune', weight: 2.9 },
  { regex: /(?<![a-zčćžšđ])iskaz[a-zčćžšđ]*\s+mjera|(?<![a-zčćžšđ])obujam(?![a-zčćžšđ])|(?<![a-zčćžšđ])obujma(?![a-zčćžšđ])/i, label: 'iskaz mjera / obujam građevine', stem: 'obujm', weight: 2.9 },
  { regex: /(?<![a-zčćžšđ])projektant[a-zčćžšđ]*|(?<![a-zčćžšđ])glavn[a-zčćžšđ]*\s+projekt[a-zčćžšđ]*/i, label: 'glavni projekt / projektant', stem: 'projektant', weight: 2.6 },
  { regex: /(?<![a-zčćžšđ])obustav[a-zčćžšđ]*\s+(?:postupk|gradnj)[a-zčćžšđ]*|(?<![a-zčćžšđ])odustan[a-zčćžšđ]*\s+od\s+gradnj[a-zčćžšđ]*/i, label: 'obustava postupka / odustanak', stem: 'obustav', weight: 2.8 },
  { regex: /(?<![a-zčćžšđ])korekcijsk[a-zčćžšđ]*\s+koeficijent[a-zčćžšđ]*/i, label: 'korekcijski koeficijent', stem: 'korekcijsk', weight: 2.7 },
  { regex: /(?<![a-zčćžšđ])tarifn[a-zčćžšđ]*\s+razred[a-zčćžšđ]*/i, label: 'tarifni razred', stem: 'tarifni razred', weight: 2.4 },
  { regex: /(?<![a-zčćžšđ])eta[žz][a-zčćžšđ]+/i, label: 'etažno vlasništvo', stem: 'etaž', weight: 2.7 },
  { regex: /(?<![a-zčćžšđ])zemlji[šs]n[a-zčćžšđ]*\s*knji[žz][a-zčćžšđ]*|(?<![a-zčćžšđ])zk\.?\s*ul/i, label: 'zemljišne knjige', stem: 'zemljišn', weight: 2.2 },
  { regex: /(?<![a-zčćžšđ])javn[a-zčćžšđ]*\s+isprav[a-zčćžšđ]*|(?<![a-zčćžšđ])teret\s+dokaza/i, label: 'javna isprava / teret dokaza', stem: 'javne isprave', weight: 2.8 },
  { regex: /(?<![a-zčćžšđ])oborinsk[a-zčćžšđ]*\s+vod[a-zčćžšđ]*/i, label: 'oborinske vode', stem: 'oborinsk', weight: 3.0 },
  { regex: /(?<![a-zčćžšđ])javn[a-zčćžšđ]*\s+vodn[a-zčćžšđ]*\s+dobr[a-zčćžšđ]*/i, label: 'javno vodno dobro', stem: 'vodnog dobra', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])koncesij[a-zčćžšđ]*/i, label: 'naknada za koncesiju', stem: 'koncesij', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])za[šs]tit[a-zčćžšđ]*\s+voda/i, label: 'naknada za zaštitu voda', stem: 'zaštitu voda', weight: 2.9 },
  { regex: /(?<![a-zčćžšđ])kori[šs]tenj[a-zčćžšđ]*\s+voda/i, label: 'naknada za korištenje voda', stem: 'korištenje voda', weight: 2.9 },
  { regex: /(?<![a-zčćžšđ])obnov[a-zčćžšđ]*\s+postupk[a-zčćžšđ]*/i, label: 'obnova postupka', stem: 'obnov', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])ni[šs]tav[a-zčćžšđ]*\s+rje[šs]enj[a-zčćžšđ]*|(?<![a-zčćžšđ])ogla[šs][a-zčćžšđ]*\s+rje[šs]enj[a-zčćžšđ]*\s+ni[šs]tav/i, label: 'oglašavanje rješenja ništavim', stem: 'ništav', weight: 3.3 },
  { regex: /(?<![a-zčćžšđ])čl(?:anak|anka|\.)\s*129\b|(?<![a-zčćžšđ])ukidanj[a-zčćžšđ]*\s+zakonit[a-zčćžšđ]*/i, label: 'poništavanje i ukidanje (čl. 129. ZUP)', stem: 'članka 129', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])tro[šs]kov[a-zčćžšđ]*(?:\s+(?:postupk[a-zčćžšđ]*|upravnog\s+spora|spora))?/i, label: 'troškovi postupka / spora', stem: 'troškov', weight: 3.1 },
  { regex: /(?<![a-zčćžšđ])odgovor[a-zčćžšđ]*\s+na\s+tu[žz]b[a-zčćžšđ]*/i, label: 'odgovor na tužbu', stem: 'odgovor na tužbu', weight: 3.2 },
  { regex: /(?<![a-zčćžšđ])aerodrom[a-zčćžšđ]*|(?<![a-zčćžšđ])zra[čc]n[a-zčćžšđ]*\s+luk[a-zčćžšđ]*|(?<![a-zčćžšđ])uzletno[- ]sletn[a-zčćžšđ]+/i, label: 'aerodrom / zračna luka (ZZP)', stem: 'aerodrom', weight: 3.1 },
];

/**
 * Opći birokratski i pravni stopwordi koji se pojavljuju u gotovo svakom rješenju i ne nose razlikovnu vrijednost.
 */
const LEGAL_STOPWORDS = new Set([
  'republika', 'hrvatska', 'hrvatske', 'hrvatskoj', 'hrvatskim', 'ministarstvo', 'ministarstva',
  'zaštite', 'okoliša', 'zelene', 'tranzicije', 'gospodarstva', 'održivog', 'razvoja', 'poljoprivrede',
  'vode', 'vodama', 'vodnog', 'vodnoga', 'vodnih', 'vodno', 'uređenje', 'uređenja', 'doprinos', 'doprinosa',
  'naknada', 'naknade', 'naknadu', 'naknadi', 'obračun', 'obračuna', 'obračunu', 'plaćanje', 'plaćanja',
  'rješenje', 'rješenja', 'rješenjem', 'rješenju', 'pobijano', 'pobijanog', 'pobijanim', 'prvostupanjsko',
  'prvostupanjskog', 'prvostupanjskom', 'drugostupanjsko', 'drugostupanjskog', 'drugostupanjskom',
  'tijelo', 'tijela', 'tijelu', 'žalba', 'žalbe', 'žalbi', 'žalbu', 'žalbom', 'žalitelj', 'žalitelja',
  'žaliteljica', 'žaliteljice', 'žalitelju', 'podnositelj', 'podnositelja', 'podnositeljica', 'stranka',
  'stranke', 'stranci', 'obveznik', 'obveznika', 'obvezniku', 'predmet', 'predmeta', 'predmetu', 'spis',
  'spisa', 'spisu', 'klasa', 'urbroj', 'broj', 'broja', 'datum', 'dana', 'godine', 'godina', 'zagreb',
  'zagrebu', 'članak', 'članka', 'članku', 'člankom', 'stavak', 'stavka', 'stavku', 'stavkom', 'točka',
  'točke', 'točkom', 'zakon', 'zakona', 'zakonu', 'zakonom', 'uredba', 'uredbe', 'pravilnik', 'pravilnika',
  'narodne', 'novine', 'općem', 'upravnom', 'upravni', 'upravnog', 'upravnoj', 'upravne', 'postupak',
  'postupka', 'postupku', 'spor', 'spora', 'sporu', 'sud', 'suda', 'sudu', 'visoki', 'visokog', 'izreka',
  'izreci', 'obrazloženje', 'obrazloženja', 'obrazloženju', 'uputa', 'pravnom', 'lijeku', 'osnovana',
  'neosnovana', 'odbija', 'poništava', 'vraća', 'donosi', 'navodi', 'navodima', 'ističe', 'smatra',
  'predlaže', 'temelju', 'sukladno', 'odredbi', 'odredbama', 'propisano', 'propisuje', 'utvrđeno',
  'utvrdilo', 'činjenično', 'stanje', 'materijalnog', 'prava', 'pravilno', 'zakonito', 'izjavljena',
  'protiv', 'kojim', 'kojem', 'kojeg', 'koja', 'koje', 'koji', 'koju', 'kako', 'tako', 'zbog', 'radi',
  'ovog', 'ovoga', 'ovom', 'ovoj', 'ove', 'ovaj', 'svoje', 'svojim', 'svom', 'nije', 'jesu', 'biti',
  'bila', 'bilo', 'bili', 'može', 'mogu', 'mora', 'treba', 'valja', 'slijedom', 'navedenog', 'svega',
  'između', 'ostalog', 'odnosno', 'međutim', 'nadalje', 'također', 'stoga', 'budući', 'prema', 'samo',
  'više', 'nego', 'kroz', 'prije', 'poslije', 'nakon', 'prilikom', 'povodom', 'vezi', 'oko', 'kod',
  'kada', 'gdje', 'nego', 'niti', 'ipak', 'ovdje', 'tamo', 'vrsta', 'iznos', 'iznosa', 'iznosu', 'eura',
  'kuna', 'mjesečno', 'ukupno', 'adresa', 'adresi', 'ulica', 'ulici', 'pravna', 'osoba', 'fizička',
  'vodnogospodarski', 'odjel', 'ispostava', 'mali', 'sliv', 'pismohrana', 'dostaviti', 'stranica',
  'primljeno', 'klasifikacijska', 'oznaka', 'urudžbeni', 'elektronički', 'potpis', 'savjetnik',
  'praksa', 'praksi', 'praksu', 'prakse', 'primjenjuje', 'primjenjuju', 'primjena', 'primjeni',
  'stvar', 'stvari', 'smatra', 'smatraju', 'pitanje', 'pitanja', 'slučaj', 'slučaju', 'konkretnom',
  'voda', 'nekretnina', 'nekretnine', 'nekretnini', 'nekretninu', 'nekretninama', 'prostor', 'prostora',
  'prostoru', 'prostorom', 'prostori', 'djelatnost', 'djelatnosti', 'vidi', 'presuda', 'presude', 'presudu',
  'presudom', 'propisanom', 'propisani', 'propisana', 'roku', 'roka', 'aktom', 'akta', 'aktu',
  'odvjetnik', 'odvjetnika', 'odvjetniku', 'odvjetnica', 'odvjetnice', 'punomoćnik', 'punomoćnika',
  'tužitelj', 'tužitelja', 'tužitelju', 'tuženik', 'tuženika', 'tuženiku', 'radi', 'koji', 'koja',
  // Općeniti glagoli i upitne riječi koje ne smiju zagađivati pretragu baze prakse
  'žali', 'žale', 'žalio', 'žalila', 'traži', 'traže', 'tražio', 'tražila', 'tražiti', 'traženo',
  'osporava', 'osporavaju', 'osporio', 'osporila', 'osporavati', 'tvrdi', 'tvrde', 'tvrdio', 'tvrdila', 'tvrdeći',
  'obavlja', 'obavljaju', 'obavljanje', 'obavljati', 'pokrenuo', 'pokrenula', 'pokrenut', 'pokrenuti', 'pokretanje',
  'uprava', 'uprave', 'upravi', 'upravu', 'upravom', 'oblik', 'oblika', 'obliku', 'oblikom',
  'izdan', 'izdana', 'izdano', 'izdane', 'izdani', 'izdavanje', 'izdati',
  'pripremi', 'pripremiti', 'obrazloži', 'obrazložiti', 'napiši', 'napisati', 'sastavi', 'sastaviti',
  'analiziraj', 'provjeri', 'provjeriti', 'objasni', 'objasniti', 'odgovori', 'uputi', 'usporedi',
  'prigovor', 'prigovora', 'prigovoru', 'prigovorom', 'zahtjev', 'zahtjeva', 'zahtjevu', 'zahtjevom',
  'utvrđivanje', 'utvrđivanja', 'utvrditi', 'utvrđuje', 'naplata', 'naplate', 'naplatu', 'naplati', 'naplatiti',
  'odluka', 'odluke', 'odluku', 'odlukom', 'tužba', 'tužbe', 'tužbi', 'tužbu', 'tužbom', 'tužbeni', 'tužbenog',
  'razlog', 'razloga', 'razloge', 'razlozima', 'osnova', 'osnove', 'osnovi', 'osnovu', 'temelj', 'temelja',
  'donijelo', 'donijela', 'donio', 'doneseno', 'donesena', 'donesen', 'donošenje', 'donošenja',
  'podnio', 'podnijela', 'podnesena', 'podnesen', 'podnesak', 'podneska', 'postupio', 'postupilo', 'postupanje',
  'navedeno', 'navedene', 'navedeni', 'navedena', 'navedenih', 'navedenim', 'navedenog',
  'primjeni', 'primjene', 'primjenu', 'koristi', 'koriste', 'korištenje', 'korištenja', 'tarifi', 'tarife', 'tarifa',
  'stanje', 'stanja', 'stanju', 'ulaze', 'ulazi', 'spisu', 'predmetni', 'predmetnog', 'predmetne', 'predmetna',
  'svaki', 'svaka', 'svako', 'svih', 'svim', 'svima', 'ovdje', 'odnosu', 'smislu', 'smisla', 'pogledu',
  'vlasništvo', 'vlasništva', 'vlasništvu', 'vlasnik', 'vlasnika', 'vlasniku', 'upisan', 'upisana', 'upisano',
  'korist', 'koristi', 'rješavanje', 'rješavanja', 'rješavanju', 'postupanja', 'rješava',
]);

/**
 * Jednostavan i robustan hrvatski stemmer za pretragu korijena riječi kroz sve padeže.
 */
export function croatianStem(word: string): string {
  const clean = word
    .toLowerCase()
    .replace(/[^a-zčćžšđ0-9]/gi, '')
    .trim();

  if (clean.length <= 4) return clean;

  const suffixes = [
    'ovima', 'evima', 'ijama', 'anjima', 'enjima', 'ostima',
    'skoga', 'skome', 'skima', 'čkoga', 'čkome',
    'ama', 'ima', 'om', 'em', 'og', 'eg', 'oj', 'ih', 'im', 'uh', 'mu',
    'ost', 'osti', 'ošću', 'anje', 'anja', 'anju', 'enje', 'enja', 'enju',
    'ska', 'ske', 'ski', 'sko', 'sku', 'čka', 'čke', 'čki', 'čko', 'čku',
    'na', 'ne', 'ni', 'no', 'nu', 'a', 'e', 'i', 'o', 'u',
  ];

  for (const suf of suffixes) {
    if (clean.endsWith(suf) && clean.length - suf.length >= 4) {
      return clean.slice(0, clean.length - suf.length);
    }
  }
  return clean;
}

/**
 * Izvlači najvažnije pravne pojmove i ključne riječi iz korisnikovog upita, napomene voditelja i teksta spisa.
 */
export function extractCaseKeywords(params: {
  explicitKeywords?: string[];
  queryText?: string;
  napomena?: string;
  podrucje?: string;
  zalbaText?: string;
  spisText?: string;
  maxKeywords?: number;
}): ExtractedKeyword[] {
  const {
    explicitKeywords = [],
    queryText = '',
    napomena = '',
    zalbaText = '',
    spisText = '',
    maxKeywords = 10,
  } = params;

  const resultMap = new Map<string, ExtractedKeyword>();

  const addKw = (label: string, stem: string, weight: number) => {
    const normStem = stem.trim().toLowerCase();
    if (normStem.length < 3) return;
    const existing = resultMap.get(normStem);
    if (!existing || weight > existing.weight) {
      resultMap.set(normStem, { label: label.trim(), stem: normStem, weight });
    }
  };

  // 1. Ručno zadane ključne riječi korisnika (najviši prioritet)
  for (const rawKw of explicitKeywords) {
    const trimmed = rawKw.trim();
    if (!trimmed) continue;
    if (trimmed.includes(' ')) {
      // Višerječni izraz — koristi korijen glavnih riječi ili sam izraz
      const words = trimmed.split(/\s+/).filter((w) => w.length >= 3);
      if (words.length === 2) {
        addKw(trimmed, `${croatianStem(words[0])}%${croatianStem(words[1])}`, 4.5);
      } else {
        addKw(trimmed, trimmed.toLowerCase(), 4.5);
      }
    } else {
      addKw(trimmed, croatianStem(trimmed), 4.5);
    }
  }

  // 2. Prepoznavanje domenskih pravnih instituta (prvo u napomeni i upitu, zatim u žalbi i spisu)
  const highPriorityText = `${napomena}\n${queryText}`;
  const fullCorpus = `${highPriorityText}\n${zalbaText.slice(0, 12000)}\n${spisText.slice(0, 8000)}`;

  for (const concept of LEGAL_CONCEPT_PATTERNS) {
    if (concept.regex.test(highPriorityText)) {
      addKw(concept.label, concept.stem, concept.weight + 1.2);
    } else if (concept.regex.test(fullCorpus)) {
      addKw(concept.label, concept.stem, concept.weight);
    }
  }

  // 3. Ekstrakcija specifičnih pojmova iz napomene voditelja i korisnikovog upita (npr. "Budimir", "bazen", "solarne")
  const tokenizeDistinctive = (text: string, baseWeight: number, maxTake: number) => {
    const words = text
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => /^[a-zčćžšđ]{4,}$/i.test(w));

    const freq = new Map<string, { surface: string; count: number }>();
    for (const w of words) {
      const lower = w.toLowerCase();
      if (LEGAL_STOPWORDS.has(lower)) continue;
      const stem = croatianStem(lower);
      if (stem.length < 4 || LEGAL_STOPWORDS.has(stem)) continue;
      const prev = freq.get(stem);
      if (prev) {
        prev.count += 1;
      } else {
        freq.set(stem, { surface: lower, count: 1 });
      }
    }

    const sorted = [...freq.entries()]
      .sort((a, b) => {
        if (b[1].count !== a[1].count) return b[1].count - a[1].count;
        // Kod iste učestalosti prednost daj dužim, specifičnijim pravnim pojmovima (npr. "fiducijarni" > "stanu")
        return b[0].length - a[0].length;
      })
      .slice(0, maxTake);

    for (const [stem, info] of sorted) {
      if (!resultMap.has(stem)) {
        addKw(info.surface, stem, baseWeight + Math.min(0.6, info.count * 0.15));
      }
    }
  };

  if (napomena.trim()) tokenizeDistinctive(napomena, 3.4, 6);
  if (queryText.trim()) tokenizeDistinctive(queryText, 2.9, 7);
  if (zalbaText.trim()) tokenizeDistinctive(zalbaText.slice(0, 6000), 1.7, 5);
  else if (spisText.trim()) tokenizeDistinctive(spisText.slice(0, 5000), 1.5, 4);

  return [...resultMap.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxKeywords);
}

// ============================================================================
// MEMORIJSKI KATALOG NASLOVA PRAKSE (1.600 odluka, TTL 5 min)
// ============================================================================
interface PraksaCatalogItem {
  id: number;
  naziv_datoteke: string;
}

let cachedCatalog: { items: PraksaCatalogItem[]; expiresAt: number } | null = null;

export function invalidatePraksaCatalog() {
  cachedCatalog = null;
}

export async function getPraksaCatalog(): Promise<PraksaCatalogItem[]> {
  if (cachedCatalog && Date.now() < cachedCatalog.expiresAt && cachedCatalog.items.length > 0) {
    return cachedCatalog.items;
  }

  const all: PraksaCatalogItem[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('praksa')
      .select('id, naziv_datoteke')
      .eq('chunk_index', 0)
      .order('id', { ascending: false })
      .range(from, from + pageSize - 1);

    if (error || !data || data.length === 0) break;
    for (const row of data) {
      all.push({ id: row.id, naziv_datoteke: row.naziv_datoteke });
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }

  const dedupMap = new Map<string, PraksaCatalogItem>();
  for (const item of all) {
    if (!dedupMap.has(item.naziv_datoteke)) {
      dedupMap.set(item.naziv_datoteke, item);
    }
  }

  const items = Array.from(dedupMap.values());
  cachedCatalog = {
    items,
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  return items;
}

function parseVector(raw: unknown): number[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw as number[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function extractMessageText(message: any): string {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.parts)) {
    return message.parts.map((p: any) => p.text || '').join(' ');
  }
  return '';
}

export function buildRetrievalQuery(messages: any[]): string {
  const userMessages = messages.filter((m) => m.role === 'user').map(extractMessageText).filter(Boolean);
  const last = userMessages[userMessages.length - 1] || '';
  const prev = userMessages[userMessages.length - 2];
  if (prev && last.length < 80) return `${prev}\n${last}`;
  return last;
}

export function buildCaseRetrievalQuery(
  queryText: string,
  dokumenti: { tip_dokumenta: string; raw_text: string }[],
  napomena?: string
): string {
  const prefix = napomena ? `${queryText}\nNapomena o predmetu: ${napomena}` : queryText;
  if (!dokumenti || dokumenti.length === 0) return prefix;

  const sorted = [...dokumenti].sort((a, b) => {
    const score = (tip: string) => {
      const t = tip.toLowerCase();
      if (t.includes('žalba') || t.includes('zalba')) return 0;
      if (t.includes('rješenje') || t.includes('rjesenje') || t.includes('spis')) return 1;
      return 2;
    };
    return score(a.tip_dokumenta) - score(b.tip_dokumenta);
  });

  const perDocBudget = Math.max(900, Math.floor(4200 / sorted.length));
  const snippets = sorted.map((doc) => {
    const raw = (doc.raw_text || '').trim();
    if (raw.length <= perDocBudget) {
      return `[${doc.tip_dokumenta}]\n${raw}`;
    }
    const headLen = Math.floor(perDocBudget * 0.45);
    const tailLen = perDocBudget - headLen;
    const midStart = Math.max(headLen, Math.floor(raw.length * 0.35));
    return `[${doc.tip_dokumenta}]\n${raw.slice(0, headLen)}\n...\n${raw.slice(midStart, midStart + tailLen)}`;
  });

  return `${prefix}\n\n${snippets.join('\n\n')}`.slice(0, 5000);
}

export function isSudskaPraksaTitle(nazivDatoteke: string): boolean {
  const bracket = nazivDatoteke.match(/^\[([^\]]+)\]/)?.[1] || '';
  if (/mi[šs]ljenja i naputci|neupravno/i.test(bracket)) return false;
  return /praksa upravnih sudova|upravnih sudova|upravni spor/i.test(bracket || nazivDatoteke);
}

export function matchesPraksaScope(nazivDatoteke: string, scope: PraksaFilterScope): boolean {
  if (!scope || scope === 'sve') return true;
  const isSudska = isSudskaPraksaTitle(nazivDatoteke);

  switch (scope) {
    case 'nuv':
      return /naknada za ure[đd]enje voda|\bnuv\b/i.test(nazivDatoteke);
    case 'vd':
      return /vodni doprinos|\bvd\b/i.test(nazivDatoteke);
    case 'sudska':
      return isSudska;
    case 'upravna':
      return !isSudska;
    default:
      return true;
  }
}

function matchesCasePodrucje(nazivDatoteke: string, podrucje?: string): boolean {
  if (!podrucje || podrucje === 'Ostalo') return false;
  const meta = getPodrucjeMeta(podrucje);
  if (!meta?.praksaPattern) return false;
  const bracketHeader = nazivDatoteke.match(/^\[([^\]]+)\]/)?.[1];
  if (bracketHeader) {
    return meta.praksaPattern.test(bracketHeader);
  }
  return meta.praksaPattern.test(nazivDatoteke);
}

async function embedQuery(text: string, dimensions: number): Promise<number[] | null> {
  try {
    const { embedding } = await embed({
      model: google.textEmbeddingModel(EMBEDDING_MODEL),
      value: text.slice(0, 6000),
      providerOptions: {
        google: { outputDimensionality: dimensions, taskType: 'RETRIEVAL_QUERY' },
      },
    });
    return embedding;
  } catch (err: any) {
    console.error(`embedQuery (${dimensions}d) greška:`, err?.message || err);
    return null;
  }
}

function zakonTail(naziv: string): string {
  return naziv.replace(/^(?:zakon|uredba|pravilnik)\s+o\s+/i, '').toLowerCase();
}

/**
 * Pronalazi najbliži spomenuti propis u zadanom tekstu (po najranijoj poziciji u prozoru,
 * umjesto proizvoljnog redoslijeda u listi propisa).
 */
function detectZakon(text: string, nazivi: string[]): string | null {
  const lower = text.toLowerCase();
  let bestNaziv: string | null = null;
  let bestIndex = Infinity;
  let bestLen = 0;

  for (const naziv of nazivi) {
    const tail = zakonTail(naziv);
    if (tail && tail.length >= 5) {
      const idx = lower.indexOf(tail);
      if (idx !== -1 && (idx < bestIndex || (idx === bestIndex && tail.length > bestLen))) {
        bestIndex = idx;
        bestNaziv = naziv;
        bestLen = tail.length;
      }
    }
    const kratica = KRATICE_ZAKONA[naziv];
    if (kratica) {
      const m = kratica.exec(text);
      if (m && (m.index < bestIndex || (m.index === bestIndex && m[0].length > bestLen))) {
        bestIndex = m.index;
        bestNaziv = naziv;
        bestLen = m[0].length;
      }
    }
  }

  return bestNaziv;
}

export function extractArticleRefs(
  text: string,
  nazivi: string[],
  defaultZakon: string | null
): { zakon: string; broj: string }[] {
  const refs: { zakon: string; broj: string }[] = [];
  const re =
    /(?<![a-zA-ZčćžšđČĆŽŠĐ])(?:članak|članka|članku|člankom|članaka|člancima|članci|čl\.)\s*((?:\d+(?:\.[a-z]|[a-z])?(?![a-zčćžšđ])\.?(?:\s*(?:stavak|stavka|stavku|st\.|točka|točke|točki|toč\.|t\.)\s*\d+\.?)*\s*(?:,|i|te|ili)?\s*)+)/gi;

  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const numsPart = m[1].replace(
      /(?:stavak|stavka|stavku|st\.|točka|točke|točki|toč\.|t\.)\s*\d+\.?/gi,
      ' '
    );
    const brojevi = numsPart.match(/\d+(?:\.[a-z]|[a-z])?(?![a-zčćžšđ])/gi) || [];

    const afterStart = m.index + m[0].length;
    const afterWindow = text.slice(m.index, afterStart + 110);
    const beforeWindow = text.slice(Math.max(0, m.index - 75), m.index);
    const zakon =
      detectZakon(afterWindow, nazivi) ||
      detectZakon(beforeWindow, nazivi) ||
      defaultZakon;
    if (!zakon) continue;

    for (const broj of brojevi) {
      refs.push({ zakon, broj: broj.toLowerCase() });
    }
  }

  const seen = new Set<string>();
  return refs.filter((r) => {
    const key = `${r.zakon}|${r.broj.replace('.', '')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function fetchArticles(
  refs: { zakon: string; broj: string }[],
  izvor: ZakonIzvorTip,
  limit = 16
): Promise<ZakonClanak[]> {
  if (refs.length === 0) return [];
  const byZakon = new Map<string, Set<string>>();
  for (const r of refs.slice(0, limit)) {
    const set = byZakon.get(r.zakon) || new Set<string>();
    const subMatch = r.broj.match(/^(\d+)\.?([a-z])$/i);
    if (subMatch) {
      const [, num, letter] = subMatch;
      const l = letter.toLowerCase();
      // Pokrij sve varijante zapisa u bazi: "Članak 14.a", "Članak 14.a.", "Članak 14a.", "Članak 14a"
      set.add(`Članak ${num}.${l}`);
      set.add(`Članak ${num}.${l}.`);
      set.add(`Članak ${num}${l}.`);
      set.add(`Članak ${num}${l}`);
    } else {
      set.add(`Članak ${r.broj}.`);
      set.add(`Članak ${r.broj}`);
    }
    byZakon.set(r.zakon, set);
  }

  const results = await Promise.all(
    [...byZakon.entries()].map(([zakon, clanciSet]) =>
      supabase
        .from('zakoni')
        .select('id, naziv_zakona, clanak_broj, tekst')
        .eq('naziv_zakona', zakon)
        .in('clanak_broj', Array.from(clanciSet))
    )
  );

  const out: ZakonClanak[] = [];
  for (const r of results) {
    if (r.error) {
      console.error('Greška pri dohvaćanju citiranih članaka:', r.error.message);
      continue;
    }
    for (const row of r.data || []) out.push({ ...(row as any), izvor });
  }
  return out;
}

function normalizePraksaSeriesKey(nazivDatoteke: string): string {
  return nazivDatoteke
    .replace(/\s*\(#\d+\)\s*/g, ' ')
    .replace(/\b20\d{2}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function createScopedPraksaStemQuery(
  stem: string,
  scope: PraksaFilterScope | 'sudska_split' | 'upravna_split',
  limit: number
) {
  let q = supabase
    .from('praksa')
    .select('id, naziv_datoteke, chunk_index, sadrzaj')
    .ilike('sadrzaj', `%${stem}%`);

  if (scope === 'sudska' || scope === 'sudska_split') {
    q = q.ilike('naziv_datoteke', '%Praksa upravnih sudova%');
  } else if (scope === 'upravna' || scope === 'upravna_split') {
    q = q.not('naziv_datoteke', 'ilike', '%Praksa upravnih sudova%');
  } else if (scope === 'nuv') {
    q = q.or(
      'naziv_datoteke.ilike.%naknada za uređenje voda%,naziv_datoteke.ilike.%naknada za uredenje voda%,naziv_datoteke.ilike.%nuv%'
    );
  } else if (scope === 'vd') {
    q = q.or('naziv_datoteke.ilike.%vodni doprinos%,naziv_datoteke.ilike.%vd%');
  }

  return q.order('id', { ascending: false }).limit(limit);
}

/**
 * Hibridna pretraga Baze prakse:
 * Spaja paralelnu SQL-filtriranu IDF pretragu po ključnim riječima (odvojeno za upravnu i sudsku praksu
 * kako noviji upravni spisi ne bi istisnuli sudske presude) s egzaktnim 3072-dim vektorskim rerankingom
 * po primarnom ključu za najbolje kandidate.
 */
export async function searchPraksaHybrid(params: {
  queryText: string;
  keywords: ExtractedKeyword[];
  catalog: PraksaCatalogItem[];
  filterScope?: PraksaFilterScope;
  casePodrucje?: string;
  preferredIshod?: 'Odbijena žalba' | 'Poništeno rješenje';
  preferAdvisorDecisions?: boolean;
  praksaCount?: number;
  queryEmbedding3072?: number[] | null;
}): Promise<PraksaIsjecak[]> {
  const {
    keywords,
    catalog,
    filterScope = 'sve',
    casePodrucje,
    preferredIshod,
    preferAdvisorDecisions = false,
    praksaCount = 6,
    queryEmbedding3072 = null,
  } = params;

  const activeStems = keywords.slice(0, filterScope === 'sve' ? 8 : 10);

  // 1. Paralelna pretraga sadržaja po svakom korijenu riječi sa SQL filtrom opsega.
  //    Kod opsega 'sve' paralelno povlačimo oba sloja (upravna + sudska praksa) da stariji ID-jevi
  //    sudskih presuda nikad ne budu istisnuti novijim upravnim rješenjima!
  const stemQueries = activeStems.map((kw) => {
    if (filterScope === 'sve') {
      return Promise.all([
        createScopedPraksaStemQuery(kw.stem, 'upravna_split', 45),
        createScopedPraksaStemQuery(kw.stem, 'sudska_split', 45),
      ]).then(([upRes, sudRes]) => ({
        kw,
        rows: [...(upRes.data || []), ...(sudRes.data || [])],
      }));
    }
    return createScopedPraksaStemQuery(kw.stem, filterScope, 80).then((res) => ({
      kw,
      rows: res.data || [],
    }));
  });

  // 2. Usporedno pretraži i naslove u memorijskom katalogu (0ms) za imena stranaka, gradove ili kategorije
  const titleMatchedNames = new Set<string>();
  const titleKeywordsMap = new Map<string, string[]>();
  for (const item of catalog) {
    if (!matchesPraksaScope(item.naziv_datoteke, filterScope)) continue;
    const lowerTitle = item.naziv_datoteke.toLowerCase();
    for (const kw of activeStems) {
      const probe = kw.stem.replace(/%/g, ' ');
      if (probe.length >= 4 && lowerTitle.includes(probe)) {
        titleMatchedNames.add(item.naziv_datoteke);
        const list = titleKeywordsMap.get(item.naziv_datoteke) || [];
        if (!list.includes(kw.label)) list.push(kw.label);
        titleKeywordsMap.set(item.naziv_datoteke, list);
      }
    }
  }

  const [perStemResults, titleChunksRes] = await Promise.all([
    Promise.all(stemQueries),
    titleMatchedNames.size > 0
      ? supabase
          .from('praksa')
          .select('id, naziv_datoteke, chunk_index, sadrzaj')
          .in('naziv_datoteke', Array.from(titleMatchedNames).slice(0, 25))
          .lte('chunk_index', 2)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  interface CandidateChunk {
    id: number;
    naziv_datoteke: string;
    chunk_index: number;
    sadrzaj: string;
    lexScore: number;
    matchedLabels: Set<string>;
  }

  const chunkMap = new Map<number, CandidateChunk>();
  const docMatchedLabels = new Map<string, Set<string>>();
  const docLexicalTotal = new Map<string, number>();

  const registerDocLabel = (docName: string, label: string, addScore: number) => {
    let set = docMatchedLabels.get(docName);
    if (!set) {
      set = new Set<string>();
      docMatchedLabels.set(docName, set);
    }
    const isNewConceptForDoc = !set.has(label);
    set.add(label);
    const prevScore = docLexicalTotal.get(docName) || 0;
    // Veliki bonus kad isti spis sadrži VIŠE RAZLIČITIH ključnih riječi iz predmeta!
    docLexicalTotal.set(docName, prevScore + (isNewConceptForDoc ? addScore * 1.35 : addScore * 0.15));
  };

  for (const { kw, rows } of perStemResults) {
    if (rows.length === 0) continue;
    const filteredRows = rows.filter((r) => matchesPraksaScope(r.naziv_datoteke, filterScope));
    if (filteredRows.length === 0) continue;

    // IDF faktor rijetkosti pojma: rijedak pravni pojam nosi znatno veću težinu od općenitog
    const rarityFactor =
      filteredRows.length <= 10
        ? 1.9
        : filteredRows.length <= 28
        ? 1.5
        : filteredRows.length <= 55
        ? 1.2
        : 0.9;
    const weightedPoints = kw.weight * rarityFactor;

    for (const row of filteredRows) {
      registerDocLabel(row.naziv_datoteke, kw.label, weightedPoints);
      const existing = chunkMap.get(row.id);
      if (!existing) {
        chunkMap.set(row.id, {
          id: row.id,
          naziv_datoteke: row.naziv_datoteke,
          chunk_index: row.chunk_index,
          sadrzaj: row.sadrzaj,
          lexScore: weightedPoints,
          matchedLabels: new Set([kw.label]),
        });
      } else {
        existing.lexScore += weightedPoints * 1.25;
        existing.matchedLabels.add(kw.label);
      }
    }
  }

  for (const row of titleChunksRes.data || []) {
    if (!matchesPraksaScope(row.naziv_datoteke, filterScope)) continue;
    const tLabels = titleKeywordsMap.get(row.naziv_datoteke) || [];
    for (const lbl of tLabels) {
      registerDocLabel(row.naziv_datoteke, lbl, 3.0);
    }
    if (!chunkMap.has(row.id)) {
      chunkMap.set(row.id, {
        id: row.id,
        naziv_datoteke: row.naziv_datoteke,
        chunk_index: row.chunk_index,
        sadrzaj: row.sadrzaj,
        lexScore: 3.0,
        matchedLabels: new Set(tLabels),
      });
    }
  }

  // 3. Osiguraj kandidate iz istog specifičnog upravnog područja (npr. Zakup JVD, Vodopravne dozvole, Ovrha, Obnova...)
  //    ili kao fallback kad upit ima vrlo malo leksičkih pogodaka.
  const isSpecializedArea =
    Boolean(casePodrucje) && !['NUV', 'VD', 'Ostalo'].includes(casePodrucje || '');
  if ((isSpecializedArea || chunkMap.size < 18) && catalog.length > 0) {
    const areaTitles = catalog
      .filter(
        (c) =>
          matchesPraksaScope(c.naziv_datoteke, filterScope) &&
          (!casePodrucje ||
            casePodrucje === 'Ostalo' ||
            matchesCasePodrucje(c.naziv_datoteke, casePodrucje))
      )
      .slice(0, isSpecializedArea ? 16 : 20)
      .map((c) => c.naziv_datoteke);

    if (areaTitles.length > 0) {
      const { data: fbRows } = await supabase
        .from('praksa')
        .select('id, naziv_datoteke, chunk_index, sadrzaj')
        .in('naziv_datoteke', areaTitles)
        .in('chunk_index', [0, 2])
        .limit(36);

      for (const row of fbRows || []) {
        if (!chunkMap.has(row.id)) {
          chunkMap.set(row.id, {
            id: row.id,
            naziv_datoteke: row.naziv_datoteke,
            chunk_index: row.chunk_index,
            sadrzaj: row.sadrzaj,
            lexScore: isSpecializedArea ? 1.8 : 0.8,
            matchedLabels: new Set(),
          });
        }
      }
    }
  }

  if (chunkMap.size === 0) return [];

  // 4. Odaberi top ~72 chunka za točni 3072-dim vektorski reranking (po primarnom ključu < 500ms!)
  //    Kod opsega 'sve' rezerviramo dio slotova za sudsku praksu kako ju upravna rješenja ne bi izgurala prije vektorske provjere.
  const allCandidates = Array.from(chunkMap.values()).map((c) => {
    const docBonus = (docLexicalTotal.get(c.naziv_datoteke) || 0) * 0.45;
    const areaBonus = matchesCasePodrucje(c.naziv_datoteke, casePodrucje) ? 3.0 : 0;
    const isSudska = isSudskaPraksaTitle(c.naziv_datoteke);
    const isNeupravnoDoc = /mi[šs]ljenja i naputci|neupravno/i.test(c.naziv_datoteke);
    const isAdvisorRjesenje = !isSudska && (!isNeupravnoDoc || casePodrucje === 'NEUPRAVNO');
    const advisorBonus = preferAdvisorDecisions && isAdvisorRjesenje ? 2.0 : 0;
    return {
      ...c,
      isSudska,
      preRankScore: c.lexScore + docBonus + areaBonus + advisorBonus,
    };
  });

  allCandidates.sort((a, b) => b.preRankScore - a.preRankScore);

  let topForVectors = allCandidates.slice(0, 72);
  if (filterScope === 'sve' && allCandidates.length > 72) {
    const sudskaPool = allCandidates.filter((c) => c.isSudska);
    const upravnaPool = allCandidates.filter((c) => !c.isSudska);
    const targetSudska = Math.min(sudskaPool.length, 30);
    const targetUpravna = Math.min(upravnaPool.length, 72 - targetSudska);
    const pickedIds = new Set<number>();
    const balanced: typeof allCandidates = [];

    for (const c of sudskaPool.slice(0, targetSudska)) {
      pickedIds.add(c.id);
      balanced.push(c);
    }
    for (const c of upravnaPool.slice(0, targetUpravna)) {
      pickedIds.add(c.id);
      balanced.push(c);
    }
    for (const c of allCandidates) {
      if (balanced.length >= 72) break;
      if (!pickedIds.has(c.id)) {
        pickedIds.add(c.id);
        balanced.push(c);
      }
    }
    topForVectors = balanced;
  }

  const vectorSimilarityById = new Map<number, number>();
  if (queryEmbedding3072 && topForVectors.length > 0) {
    const ids = topForVectors.map((c) => c.id);
    const { data: vecRows, error: vecErr } = await supabase
      .from('praksa')
      .select('id, embedding')
      .in('id', ids);

    if (vecErr) {
      console.warn('Upozorenje pri PK dohvatu vektora prakse:', vecErr.message);
    } else {
      for (const vr of vecRows || []) {
        const vec = parseVector(vr.embedding);
        if (vec && vec.length === queryEmbedding3072.length) {
          vectorSimilarityById.set(vr.id, cosineSimilarity(queryEmbedding3072, vec));
        }
      }
    }
  }

  // Normalizacija leksičkog rezultata u raspon [0, 1] radi kombiniranja s kosinusnom sličnošću
  const maxPreRank = Math.max(1, ...topForVectors.map((c) => c.preRankScore));

  // 5. Grupiraj po dokumentu (do 2 najbolja chunka po odluci) i izračunaj završni hibridni score
  const groupedDocs = new Map<
    string,
    {
      id: number;
      naziv_datoteke: string;
      chunks: Array<{ chunk_index: number; sadrzaj: string; score: number }>;
      hybridScore: number;
      cosineSim: number;
      matchedKeywords: string[];
    }
  >();

  for (const cand of topForVectors) {
    const cos = vectorSimilarityById.get(cand.id) ?? 0;
    const normLex = Math.min(1, cand.preRankScore / Math.max(12, maxPreRank));
    const meta = parsePraksaMetadata(cand.naziv_datoteke, cand.sadrzaj);

    let bonus = 0;
    if (matchesCasePodrucje(cand.naziv_datoteke, casePodrucje)) bonus += 0.07;
    if (preferredIshod && meta.ishod === preferredIshod) bonus += 0.05;
    if (meta.godina && Number(meta.godina) >= 2022) bonus += 0.04; // novija praksa (EUR, važeći ZUP/ZFVG)
    if (preferAdvisorDecisions && meta.vrsta === 'Drugostupanjsko rješenje') bonus += 0.06;

    const combined =
      cos > 0
        ? Math.min(0.98, cos * 0.56 + normLex * 0.38 + bonus)
        : Math.min(0.95, 0.45 + normLex * 0.45 + bonus);

    const existing = groupedDocs.get(cand.naziv_datoteke);
    const docLabels = Array.from(docMatchedLabels.get(cand.naziv_datoteke) || []);

    if (!existing) {
      groupedDocs.set(cand.naziv_datoteke, {
        id: cand.id,
        naziv_datoteke: cand.naziv_datoteke,
        chunks: [{ chunk_index: cand.chunk_index, sadrzaj: cand.sadrzaj, score: combined }],
        hybridScore: combined,
        cosineSim: cos,
        matchedKeywords: docLabels,
      });
    } else {
      if (combined > existing.hybridScore) existing.hybridScore = combined;
      if (cos > existing.cosineSim) existing.cosineSim = cos;
      if (
        existing.chunks.length < 2 &&
        !existing.chunks.some((ch) => ch.chunk_index === cand.chunk_index)
      ) {
        existing.chunks.push({
          chunk_index: cand.chunk_index,
          sadrzaj: cand.sadrzaj,
          score: combined,
        });
      }
    }
  }

  const allDocsRanked = Array.from(groupedDocs.values()).sort(
    (a, b) => b.hybridScore - a.hybridScore
  );

  // Deduplikacija ponavljajućih serija iste stranke (npr. E. d.d. #96, #97, #98) kako 1 serija
  // ne bi zauzela većinu rezultata umjesto raznolike prakse
  const primaryDiverse: typeof allDocsRanked = [];
  const overflowDuplicates: typeof allDocsRanked = [];
  const seenSeries = new Set<string>();
  for (const doc of allDocsRanked) {
    const sKey = normalizePraksaSeriesKey(doc.naziv_datoteke);
    if (!seenSeries.has(sKey)) {
      seenSeries.add(sKey);
      primaryDiverse.push(doc);
    } else {
      overflowDuplicates.push(doc);
    }
  }
  const diverseRanked = [...primaryDiverse, ...overflowDuplicates];

  // Uravnotežen odabir kod opsega 'sve': osiguraj da korisnik dobije i relevantnu sudsku praksu
  // i upravna rješenja (posebice vlastita drugostupanjska rješenja kod izrade nacrta).
  let selectedDocs = diverseRanked.slice(0, praksaCount);
  if (filterScope === 'sve' && diverseRanked.length > praksaCount) {
    const sudskaDocs = diverseRanked.filter(
      (d) => isSudskaPraksaTitle(d.naziv_datoteke) && d.hybridScore >= 0.55
    );
    const advisorDocs = diverseRanked.filter(
      (d) =>
        parsePraksaMetadata(d.naziv_datoteke, d.chunks[0]?.sadrzaj).vrsta ===
        'Drugostupanjsko rješenje'
    );
    const upravnaDocs = diverseRanked.filter(
      (d) => !isSudskaPraksaTitle(d.naziv_datoteke) && d.hybridScore >= 0.55
    );

    const picked = new Map<string, (typeof diverseRanked)[number]>();

    if (preferAdvisorDecisions) {
      const minAdvisor = Math.min(advisorDocs.length, Math.max(2, Math.ceil(praksaCount * 0.5)));
      const minSudska = Math.min(
        sudskaDocs.length,
        Math.max(1, Math.min(3, Math.floor(praksaCount * 0.35)))
      );
      for (const d of advisorDocs.slice(0, minAdvisor)) picked.set(d.naziv_datoteke, d);
      for (const d of sudskaDocs.slice(0, minSudska)) {
        if (picked.size >= praksaCount) break;
        picked.set(d.naziv_datoteke, d);
      }
    } else {
      const minSudska = Math.min(sudskaDocs.length, Math.min(2, Math.floor(praksaCount / 2)));
      const minUpravna = Math.min(upravnaDocs.length, Math.min(2, Math.floor(praksaCount / 2)));
      for (const d of sudskaDocs.slice(0, minSudska)) picked.set(d.naziv_datoteke, d);
      for (const d of upravnaDocs.slice(0, minUpravna)) {
        if (picked.size >= praksaCount) break;
        picked.set(d.naziv_datoteke, d);
      }
    }

    for (const d of diverseRanked) {
      if (picked.size >= praksaCount) break;
      if (!picked.has(d.naziv_datoteke)) picked.set(d.naziv_datoteke, d);
    }

    selectedDocs = Array.from(picked.values()).sort((a, b) => b.hybridScore - a.hybridScore);
  }

  return selectedDocs.map((doc) => {
    const orderedChunks = [...doc.chunks].sort((a, b) => a.chunk_index - b.chunk_index);
    const mergedText = orderedChunks.map((c) => c.sadrzaj).join('\n\n[...]\n\n');
    const meta = parsePraksaMetadata(doc.naziv_datoteke, orderedChunks[0]?.sadrzaj);
    return {
      id: doc.id,
      naziv_datoteke: doc.naziv_datoteke,
      sadrzaj: mergedText,
      similarity: doc.hybridScore,
      matchedChunksCount: orderedChunks.length,
      matchedKeywords: doc.matchedKeywords.slice(0, 6),
      ...meta,
    };
  });
}

/**
 * Spaja uzastopne chunkove dokumenta uklanjajući preklapajući tekst (~200 znakova overlapa).
 */
export function stitchChunks(chunks: string[]): string {
  if (chunks.length === 0) return '';
  if (chunks.length === 1) return chunks[0];

  let result = chunks[0].trim();
  for (let i = 1; i < chunks.length; i++) {
    const next = chunks[i].trim();
    if (!next) continue;

    const tailWindow = result.slice(-340);
    let overlapFound = 0;
    const maxProbe = Math.min(280, next.length);

    for (let len = maxProbe; len >= 25; len--) {
      const prefix = next.slice(0, len);
      const idx = tailWindow.lastIndexOf(prefix);
      if (idx !== -1 && idx + prefix.length >= tailWindow.length - 8) {
        const exactTail = result.slice(-(tailWindow.length - idx));
        if (next.startsWith(exactTail)) {
          overlapFound = exactTail.length;
          break;
        }
      }
    }

    if (overlapFound > 0) {
      result += next.slice(overlapFound);
    } else {
      result += '\n\n' + next;
    }
  }
  return result;
}

/**
 * Dohvaća cjeloviti spojeni tekst odluke iz tablice `praksa` po nazivu datoteke.
 */
export async function getFullPracticeTextByName(nazivDatoteke: string): Promise<string> {
  if (!nazivDatoteke) return '';
  const { data, error } = await supabase
    .from('praksa')
    .select('chunk_index, sadrzaj')
    .eq('naziv_datoteke', nazivDatoteke)
    .order('chunk_index', { ascending: true });

  if (error || !data || data.length === 0) return '';
  return stitchChunks(data.map((r: any) => r.sadrzaj || ''));
}

export type KnowledgeResult = {
  zakoni: ZakonClanak[];
  praksa: PraksaIsjecak[];
  dostupniZakoni: string[];
  dostupnaPraksa: string[];
  extractedKeywords: string[];
};

/**
 * Glavna RAG funkcija:
 *  1. Hibridna pretraga Baze prakse (ključne riječi + korijeni riječi + područje + 3072-dim vektorski reranking),
 *  2. Semantička pretraga zakona (768-dim) + izravno dohvaćanje citiranih članaka iz spisa i pronađene prakse.
 */
export async function searchKnowledge(
  queryText: string,
  opts: {
    zakoniCount?: number;
    praksaCount?: number;
    extraTextForRefs?: string;
    filterScope?: PraksaFilterScope;
    explicitKeywords?: string[];
    napomena?: string;
    casePodrucje?: string;
    zalbaText?: string;
    preferredIshod?: 'Odbijena žalba' | 'Poništeno rješenje';
    preferAdvisorDecisions?: boolean;
  } = {}
): Promise<KnowledgeResult> {
  const {
    zakoniCount = 8,
    praksaCount = 6,
    extraTextForRefs = '',
    filterScope = 'sve',
    explicitKeywords = [],
    napomena = '',
    casePodrucje,
    zalbaText = '',
    preferredIshod,
    preferAdvisorDecisions = false,
  } = opts;

  const extracted = extractCaseKeywords({
    explicitKeywords,
    queryText,
    napomena,
    podrucje: casePodrucje,
    zalbaText,
    spisText: extraTextForRefs,
    maxKeywords: 10,
  });

  const [emb768, emb3072, dzRes, catalog] = await Promise.all([
    zakoniCount > 0 ? embedQuery(queryText, ZAKONI_DIM) : Promise.resolve(null),
    praksaCount > 0 ? embedQuery(queryText, PRAKSA_DIM) : Promise.resolve(null),
    supabase.rpc('get_dostupni_zakoni'),
    getPraksaCatalog(),
  ]);

  const dostupniZakoni: string[] = (dzRes.data || []).map((z: any) => z.naziv_zakona);
  const dostupnaPraksa = catalog
    .map((c) => c.naziv_datoteke)
    .filter((name) => matchesPraksaScope(name, filterScope));

  const [zakoniRes, praksa] = await Promise.all([
    emb768 && zakoniCount > 0
      ? supabase.rpc('match_zakoni', {
          query_embedding: emb768,
          match_threshold: 0.5,
          match_count: zakoniCount,
        })
      : Promise.resolve({ data: [], error: null }),
    praksaCount > 0
      ? searchPraksaHybrid({
          queryText,
          keywords: extracted,
          catalog,
          filterScope,
          casePodrucje,
          preferredIshod,
          preferAdvisorDecisions,
          praksaCount,
          queryEmbedding3072: emb3072,
        })
      : Promise.resolve([] as PraksaIsjecak[]),
  ]);

  if (zakoniRes.error) console.error('match_zakoni greška:', zakoniRes.error.message);

  const semantickiZakoni: ZakonClanak[] = (zakoniRes.data || []).map((z: any) => ({
    ...z,
    izvor: 'semanticki' as const,
  }));

  let zakoni: ZakonClanak[] = [];
  if (zakoniCount > 0) {
    const zakonUPitanju = detectZakon(
      queryText + '\n' + extraTextForRefs.slice(0, 4000),
      dostupniZakoni
    );
    const defaultZakonSpis =
      zakonUPitanju || dostupniZakoni.find((n) => /općem upravnom postupku/i.test(n)) || null;
    const refsPitanje = extractArticleRefs(
      queryText + '\n' + extraTextForRefs,
      dostupniZakoni,
      defaultZakonSpis
    );

    const defaultZakonPraksa =
      dostupniZakoni.find((n) => /općem upravnom postupku/i.test(n)) || null;
    const refsPraksa = extractArticleRefs(
      praksa.map((p) => p.sadrzaj).join('\n'),
      dostupniZakoni,
      defaultZakonPraksa
    );

    const [citiraniPitanje, citiraniPraksa] = await Promise.all([
      fetchArticles(refsPitanje, 'citiran_u_pitanju', 16),
      fetchArticles(refsPraksa, 'citiran_u_praksi', 12),
    ]);

    const seen = new Set<string>();
    for (const z of [...citiraniPitanje, ...semantickiZakoni, ...citiraniPraksa]) {
      const key = `${z.naziv_zakona}|${z.clanak_broj.replace(/\.$/, '')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      zakoni.push(z);
    }
  }

  console.log(
    `RAG [scope=${filterScope}, podrucje=${casePodrucje || '-'}]: ` +
      `ključne riječi=[${extracted.map((k) => k.label).join(', ')}], ` +
      `zakoni=${zakoni.length}, odluka prakse=${praksa.length}`
  );

  return {
    zakoni,
    praksa,
    dostupniZakoni,
    dostupnaPraksa,
    extractedKeywords: extracted.map((k) => k.label),
  };
}

const IZVOR_LABEL: Record<ZakonClanak['izvor'], string> = {
  semanticki: 'pronađeno semantičkom pretragom',
  citiran_u_pitanju: 'citirano u spisu ili upitu',
  citiran_u_praksi: 'citirano u pronađenoj praksi',
};

export function formatZakoni(zakoni: ZakonClanak[]): string {
  if (zakoni.length === 0) return 'Nema relevantnih članaka zakona.';
  return zakoni
    .map(
      (z) =>
        `<clanak zakon="${z.naziv_zakona}" broj="${z.clanak_broj}" izvor="${IZVOR_LABEL[z.izvor]}">\n${z.tekst}\n</clanak>`
    )
    .join('\n\n');
}

export function formatPraksa(praksa: PraksaIsjecak[]): string {
  if (praksa.length === 0) return 'Nema relevantne upravne ni sudske prakse za odabrani filtar.';
  return praksa
    .map(
      (p) =>
        `<odluka naziv="${p.naziv_datoteke}" vrsta="${p.vrsta}" podrucje="${p.podrucje}"${
          p.godina ? ` godina="${p.godina}"` : ''
        } podudarnost="${p.similarity ? Math.round(p.similarity * 100) + '%' : 'N/A'}"${
          p.matchedKeywords && p.matchedKeywords.length > 0
            ? ` kljucne_rijeci="${p.matchedKeywords.join(', ')}"`
            : ''
        }>\n${p.sadrzaj}\n</odluka>`
    )
    .join('\n\n');
}
