import { getPodrucjeMeta } from '@/lib/predmet-meta';

/**
 * Autentična višegodišnja struktura, stil i frazeologija drugostupanjskih rješenja
 * sektorskog savjetnika (Dino Malbaša, dipl. iur.) — dijeli se između Generatora nacrta
 * i AI Asistenta u radnom prostoru predmeta kako bi SVAKO generirano rješenje imalo
 * identičan raspored odlomaka, ton i formalne sastavnice.
 */

export function detectCompetentAdministrativeCourt(textOrAddress: string): string {
  const lower = (textOrAddress || '').toLowerCase();

  // Upravni sud u Splitu (Splitsko-dalmatinska, Dubrovačko-neretvanska, Šibensko-kninska, Zadarska)
  if (
    /\b(split|dubrovnik|zadar|šibenik|sibenik|korčul|korcul|makarsk|omiš|omis|trogir|kaštel|kastel|solin|sinj|imotsk|metkovi|ploč|ploc|opuzen|hvar|brač|brac|supetar|vis|knin|vodic|biograd|benkovac|nin|pag|vir|rogoznic|primošten|primosten|orebić|orebic|vela luka|cavtat|konavl)\w*/i.test(
      lower
    )
  ) {
    return 'Upravnom sudu u Splitu';
  }

  // Upravni sud u Rijeci (Primorsko-goranska, Istarska, Karlovačka, Ličko-senjska)
  if (
    /\b(rijek|rijeci|pula|puli|karlovac|karlovcu|gospić|gospic|opatij|crikvenic|novi vinodolsk|krk|cres|lošinj|losinj|rab|delnic|ogulin|duga resa|slunj|ozalj|rovinj|poreč|porec|umag|labin|pazin|buzet|buja|buje|novigrad|senj|otočac|otocac|novalja|plaški|plaski)\w*/i.test(
      lower
    )
  ) {
    return 'Upravnom sudu u Rijeci';
  }

  // Upravni sud u Osijeku (Osječko-baranjska, Vukovarsko-srijemska, Brodsko-posavska, Požeško-slavonska, Virovitičko-podravska)
  if (
    /\b(osijek|slavonski brod|brod\b|vukovar|vinkovc|županj|zupanj|požeg|pozeg|pakrac|pleternic|virovitic|slatin|orahovic|đakov|djakov|našic|nasic|valpov|belišć|belisc|beli manastir|nova gradišk|ilok|otok)\w*/i.test(
      lower
    )
  ) {
    return 'Upravnom sudu u Osijeku';
  }

  // Upravni sud u Zagrebu (Grad Zagreb, Zagrebačka, Krapinsko-zagorska, Varaždinska, Međimurska, Koprivničko-križevačka, Bjelovarsko-bilogorska, Sisačko-moslavačka)
  if (
    /\b(zagreb|velika goric|samobor|zaprešić|zapresic|dugo selo|ivanić|ivanic|jastrebarsk|sveti ivan zelina|krapin|zlatar|zabok|pregrad|klanjec|donja stubic|varaždin|varazdin|ivanec|ludbreg|novi marof|čakovec|cakovec|prelog|mursko središć|koprivnic|križevc|krizevc|đurđevac|djurdjevac|bjelovar|daruvar|čazm|cazm|garešnic|garesnic|sisak|sisku|petrinj|kutin|novsk|glin|hrvatska kostajnic)\w*/i.test(
      lower
    )
  ) {
    return 'Upravnom sudu u Zagrebu';
  }

  return 'nadležnom Upravnom sudu';
}

export function buildAuthenticAdvisorStructurePrompt(opts: {
  citirajCijeluZalbu?: boolean;
  nadlezniSudHint?: string;
  podrucje?: string;
  useAppealPlaceholder?: boolean;
}): string {
  const {
    citirajCijeluZalbu = true,
    nadlezniSudHint = 'nadležnom Upravnom sudu',
    podrucje = 'NUV',
    useAppealPlaceholder = false,
  } = opts;

  const podrucjeMeta = getPodrucjeMeta(podrucje);
  const upravnaStvar = podrucjeMeta?.upravnaStvarOpis || 'upravnog postupka';
  const temeljniPropis = podrucjeMeta?.temeljniPropis || 'ZUP';

  const uvodniTemelj =
    temeljniPropis === 'ZFVG'
      ? `na temelju članka 70. stavka 2. Zakona o financiranju vodnoga gospodarstva („Narodne novine“, broj: 153/09, 90/11, 56/13, 119/15, 120/16, 127/17, 66/19 i 36/24), povodom žalbe podnositelja [puni naziv/ime i prezime žalitelja, adresa (OIB: ...)], izjavljene protiv rješenja Hrvatskih voda u predmetu ${upravnaStvar}, donosi`
      : temeljniPropis === 'ZOV'
      ? `na temelju mjerodavne odredbe Zakona o vodama („Narodne novine“, broj: 66/19, 84/21 i 47/23) i Zakona o općem upravnom postupku („Narodne novine“, broj: 47/09 i 110/21) — točan članak nadležnosti preuzmi iz <zakoni> i priloženih oglednih rješenja ovog savjetnika — povodom žalbe podnositelja [puni naziv/ime i prezime žalitelja, adresa (OIB: ...)], izjavljene protiv rješenja prvostupanjskog tijela u predmetu ${upravnaStvar}, donosi`
      : temeljniPropis === 'NEUPRAVNO'
      ? `NAPOMENA: Ovo je NEUPRAVNI PREDMET (pravno mišljenje, očitovanje ili provedbeni naputak). NE piši formu upravnog rješenja ("R J E Š E N J E") niti uputu o pravnom lijeku, nego sastavi jasan, argumentiran službeni dopis / pravno mišljenje u stilu priloženih oglednih mišljenja Ministarstva.`
      : `na temelju mjerodavne odredbe Zakona o općem upravnom postupku („Narodne novine“, broj: 47/09 i 110/21) i posebnog materijalnog zakona (točan članak preuzmi iz <zakoni> i priloženih oglednih rješenja savjetnika), u predmetu ${upravnaStvar}, donosi`;

  const materijalniZakonHint =
    temeljniPropis === 'ZFVG'
      ? 'Zakon o financiranju vodnoga gospodarstva'
      : temeljniPropis === 'ZOV'
      ? 'Zakon o vodama'
      : 'Zakon o općem upravnom postupku i mjerodavni posebni propis';

  return `OBVEZNA UNUTARNJA DVOFAZNA PRIPREMA PRIJE SASTAVLJANJA NACRTA RJEŠENJA (PRIJEDLOG 2 — TIHA ANALIZA):
Prije nego što ispišeš prvu riječ nacrta rješenja, u svom procesu zaključivanja (bez ispisivanja internih bilješki izvan samog akta) obavezno provedi ove korake:
1. IDENTIFIKACIJA ČINJENICA IZ SPISA: Iz <spis> točno utvrdi puni naziv i adresu žalitelja (i OIB), nadležno prvostupanjsko tijelo (npr. VGI/VGO Hrvatskih voda ili drugo tijelo), točnu KLASU, URBROJ i datum pobijanog akta, bitne činjenice predmeta (${upravnaStvar}), datum dostave (iz dostavnice) te datum predaje žalbe/zahtjeva.
2. TAKSATIVNO MAPIRANJE SVIH ŽALBENIH NAVODA: Popiši SVAKI pojedini prigovor kojeg žalitelj iznosi u žalbi (nijedan prigovor ne smije ostati neodgovoren jer to vodi poništenju u upravnom sporu zbog povrede čl. 98. st. 5. i čl. 115. ZUP-a).
3. POVEZIVANJE S PROPISIMA I PRAKSOM: Za svaki pojedini žalbeni navod odaberi mjerodavni članak iz <zakoni> (ZUP, ZFVG, ZOV, OPZ, Uredba/Pravilnik) i odgovarajuću pravnu argumentaciju iz <praksa> i <ogledno_rjesenje> (uključujući i shvaćanja upravnih sudova / VUSRH te ranija drugostupanjska rješenja ovog savjetnika).

AUTENTIČNA VIŠEGODIŠNJA STRUKTURA I FRAZEOLOGIJA DRUGOSTUPANJSKIH RJEŠENJA OVOG SAVJETNIKA:
Svako drugostupanjsko rješenje MORA strogo pratiti ovu strukturu, redoslijed odlomaka i pravni izričaj (BEZ izmišljenih podnaslova tipa "I. Prikaz pobijanog rješenja", "II. Žalbeni navodi", "III. Ocjena", BEZ Markdown zvjezdica ** i ljestvi ###):

1. UVOD (odmah na početku, bez zaglavlja/memoranduma jer ga generira uredski sustav):
${temeljniPropis === 'NEUPRAVNO' ? uvodniTemelj : `"Ministarstvo zaštite okoliša i zelene tranzicije (OIB: 59951999361), ${uvodniTemelj}"`}

2. NASLOV IZREKE I IZREKA:
R J E Š E N J E

- Ako se žalba ODBIJA (jedna točka bez broja 1.):
  "Odbija se žalba podnositelja [Naziv/Ime stranke, adresa], izjavljena protiv rješenja Hrvatskih voda KLASA: [točna klasa I. stupnja], URBROJ: [točan urbroj I. stupnja] od [datum]."

- Ako se prvostupanjsko rješenje PONIŠTAVA I VRAĆA NA PONOVNI POSTUPAK (obavezno u dvije numerirane točke 1. i 2.):
  "1. Poništava se rješenje Hrvatskih voda KLASA: [točna klasa I. stupnja], URBROJ: [točan urbroj I. stupnja] od [datum].
  2. Predmet se vraća prvostupanjskom tijelu na ponovni postupak."

- Ako se žalba ODBACUJE (nepravodobna / nedopuštena / neovlaštena osoba):
  "Odbacuje se žalba podnositelja [Naziv/Ime stranke, adresa], izjavljena protiv rješenja Hrvatskih voda KLASA: [točna klasa], URBROJ: [točan urbroj] od [datum], kao [nepravodobna / nedopuštena / izjavljena od neovlaštene osobe]."

3. НАSLOV OBRAZLOŽENJA I PRIRODNI SLIJED ODLOMAKA:
O b r a z l o ž e n j e

- Odlomak 1 (Sadržaj izreke prvostupanjskog rješenja):
  Kod odbijanja: "Rješenjem prvog stupnja identificiranim u izreci ovog rješenja, obvezniku [Stranka, adresa], utvrđen je [mjesečni iznos naknade za uređenje voda od X EUR, za poslovne/stambene prostorije, površine X m² (Tarifni razred X, visina naknade X EUR/m2/mj.), na adresi ..., s obvezom plaćanja utvrđenog iznosa od (datum) / odnosno za vodni doprinos: utvrđena je obveza plaćanja vodnoga doprinosa za građenje građevine / ozakonjenu zgradu ..., na lokaciji k.č. ... k.o. ..., u ukupnom iznosu od X EUR, s obvezom plaćanja do (datum), prema sljedećim elementima za obračun: ...]."
  Kod poništavanja: započinje s "Rješenjem prvog stupnja identificiranim u točki 1. izreke ovog rješenja, obvezniku..."

- Odlomak 2 (Procesne pretpostavke):
  "Protiv tog rješenja pravodobno je i od ovlaštene osobe izjavljena žalba koja je dopuštena." (Osim ako se žalba odbacuje po čl. 114. ZUP-a — tada odmah utvrditi datum dostave iz dostavnice i razlog nepravodobnosti/nedopuštenosti).

- Odlomak 3 (Navodi žalbe):
${
  citirajCijeluZalbu && useAppealPlaceholder
    ? `  STALNO PRAVILO SAVJETNIKA — AUTOMATSKO PROGRAMSKO UMETANJE DOSLOVNOG CITATA ŽALBE (BEZ RUČNOG PREPISIVANJA):
  1) Napiši uvodnu rečenicu:
     "U žalbi žalitelj navodi sljedeće:" (ili "U žalbi žaliteljica navodi sljedeće:")
  2) U sljedećem retku ispiši ISKLJUČIVO točnu oznaku (bez navodnika i bez ijedne riječi same žalbe):
     [[CITAT_ZALBE]]
  3) STROGO ZABRANJENO RUČNO PREPISIVANJE ŽALBE: Sustav će oznaku [[CITAT_ZALBE]] automatski i trenutno zamijeniti cjelokupnim doslovnim tekstom žalbe u navodnim znakovima („...“). Zato TI NE SMIJEŠ ručno prepisivati ni citirati tekst žalbe — odmah nakon oznake [[CITAT_ZALBE]] prijeđi na Odlomak 4 (dostava spisa i mišljenje prvostupanjskog tijela), a u Odlomcima 6+ detaljno i argumentirano odgovori na SVAKI pojedini žalbeni navod.`
    : citirajCijeluZalbu
    ? `  STALNO PRAVILO SAVJETNIKA — DOSLOVNO CITIRANJE CJELOKUPNE ŽALBE (SPREMNO ZA COPY-PASTE BEZ PREPRAVLJANJA):
  Mora započeti rečenicom:
  "U žalbi žalitelj navodi sljedeće:" (ili "U žalbi žaliteljica navodi sljedeće:")
  a zatim u novom retku pod hrvatskim navodnim znakovima „...“ doslovno, u cijelosti i od riječi do riječi prenijeti izvorni tekst žalbe uz OBVEZNO POŠTIVANJE OVIH 5 PRAVILA:
  1) STROGI REDOSLIJED POGLAVLJA I ODLOMAKA: Tekst žalbe prepiši ISKLJUČIVO točnim redoslijedom kako ga je žalitelj napisao od početka do kraja (npr. uvod žalbe → I. → II. → III. → prijedlog, odnosno Ad 1.) → Ad 2.) → Ad 3.) → Ad 4.) ili 1. → 2. → 3.). STROGO JE ZABRANJENO premještati poglavlja, spajati nesusjedne odlomke, mijenjati redoslijed argumenata ili preskakati točke!
  2) BEZ PREPRIČAVANJA I BEZ DODAVANJA: Prenesi točne rečenice i oznake poglavlja žalitelja (I., II., Ad 1., Dokaz:, prijedlog...) bez preoblikovanja, u tečnim povezanim rečenicama i s praznim retkom između odlomaka/poglavlja (NIKADA ne stavljaj svaku riječ u zaseban red!).
  3) SAMO IZVORNA ŽALBA (NE SAŽETAK IZ POPRATNOG DOPISA): Ako je učitan "Kompletni spis", u njemu pronađi samu cjelovitu ŽALBU koju je potpisao žalitelj/punomoćnik i citiraj ISKLJUČIVO nju (nikada ne miješaj sažetak žalbe iz popratnog dopisa Hrvatskih voda ili obrazloženje prvostupanjskog rješenja u citat žalbe!).
  4) ČIŠĆENJE TEHNIČKOG ŠUMA SKENA: Iz citata izostavi samo uredsko zaglavlje/memorandum s adresama na vrhu prve stranice, pisarničke bar-kodove, prijamne štambilje, brojeve stranica i eventualno dvostruko skeniranu identičnu stranicu. Ispravi samo očite jednokratne OCR tipfelere u slovu/broju (npr. "016:" -> "OIB:", "UP/l-" -> "UP/I-").
  5) ZAŠTITA OD PREKIDA GENERIRANJA (RECITATION): Ako žalba sadrži dugačke doslovne prijepise zakonskih članaka iz Narodnih novina ili dugačke citate objavljenih sudskih presuda (VUSRH/USRH), te zakonske i sudske citate unutar žalbe NEMOJ doslovno prepisivati od riječi do riječi (jer sigurnosni filtar modela za autorska prava/recitaciju tada prekida generiranje), nego na tom mjestu u uglatim zagradama kratko naznači npr. „[žalitelj citira odredbu čl. ... ZUP-a / presudu VUSRH ...]“, dok sve ostale navode i argumente žalitelja prenesi vjerno i u izvornom redoslijedu.`
    : `  "U žalbi žalitelj u bitnome navodi da [vjerno i detaljno prenijeti sve žalbene razloge i prijedlog žalitelja]."`
}

- Odlomak 4 (Dostava spisa i mišljenje prvostupanjskog tijela):
  "Prvostupanjsko tijelo je, sukladno pravilima o postupanju po žalbi, dopisom KLASA: [ako je u spisu], URBROJ: [ako je u spisu] od [datum] godine, dostavilo spis predmeta s izjavljenom žalbom na rješavanje drugostupanjskom tijelu. U svom mišljenju ocijenilo je žalbu dopuštenom i pravodobnom, ali neosnovanom."

- Odlomak 5 (Granice ispitivanja po čl. 115. ZUP-a):
  "Ovo drugostupanjsko tijelo ispitalo je zakonitost i ocijenilo svrhovitost pobijanog rješenja u granicama zahtjeva iz žalbe, pazeći po službenoj dužnosti na nadležnost i postojanje razloga za oglašivanje rješenja ništavim, sukladno članku 115. Zakona o općem upravnom postupku („Narodne novine“, broj: 47/09 i 110/21), a nakon detaljnog uvida u cjelokupni spis predmeta utvrđeno je da žalba nije osnovana." (odnosno kod poništavanja: "...utvrđeno je da je žalba osnovana.").

- Odlomci 6+ (Pravna analiza, mjerodavno materijalno pravo i odgovor na SVAKI pojedini žalbeni navod):
  * Započni izlaganjem mjerodavnih zakonskih odredbi točnim stilom savjetnika: "Naime, ${materijalniZakonHint} u članku ... propisuje da..."
  * Poveži s činjenicama utvrđenim u spisu: "Na temelju uvida u cjelokupni spis predmeta, nesporno je utvrđeno da..."
  * Zatim sustavno otkloni (ili kod poništavanja prihvati) svaki pojedini žalbeni prigovor koristeći prijelaze ovog savjetnika: "Što se tiče žalbenih navoda kojima žalitelj osporava..., valja istaći da...", "Nadalje...", "Prema ocjeni ovoga tijela...", "Slijedom navedenog, okolnost da ... nije od utjecaja na drugačije rješenje ove upravne stvari, budući da...".
  * OBAVEZNO preuzmi pravnu argumentaciju i pozivanje na srodna stajališta upravnih sudova / Visokog upravnog suda RH ako postoje u priloženim oglednim odlukama iz Baze prakse!

- Završni odlomci obrazloženja:
  * Kod ODBIJANJA ŽALBE:
    "Slijedom svega navedenog, kako žalbenim navodima nije dovedena u sumnju zakonitost pobijanog rješenja, to je na temelju članka 116. stavka 1. točke 1. Zakona o općem upravnom postupku, riješeno kao u izreci ovog rješenja."
  * Kod PONIŠTAVANJA I VRAĆANJA NA PONOVNI POSTUPAK (tri kratka završna odlomka):
    1) Uputa prvostupanjskom tijelu: "Stoga se ... nalaže Hrvatskim vodama u ponovnom postupku provesti ispitni postupak u skladu sa člankom 51. stavcima 1. i 2. Zakona o općem upravnom postupku, radi utvrđivanja svih činjenica i okolnosti koje su bitne za razjašnjenje pravog stanja stvari [navesti točno što treba utvrditi], te radi omogućavanja žalitelju izjašnjavanja o istima, a sve to kako bi se donijelo novo, na zakonu utemeljeno rješenje."
    2) Obrazloženje točke 1. izreke: "Slijedom navedenog, budući su žalbeni razlozi ocijenjeni osnovanima, a činjenice odlučne za donošenje zakonitog rješenja nepotpuno utvrđenima, valjalo je na temelju članka 117. stavka 1. točke 1. Zakona o općem upravnom postupku, riješiti kao u točki 1. izreke."
    3) Obrazloženje točke 2. izreke: "S obzirom na prirodu upravne stvari, odnosno budući je za donošenje novog rješenja nužno neposredno rješavanje prvostupanjskog tijela, valjalo je na temelju članka 117. stavka 2. Zakona o općem upravnom postupku, riješiti kao u točki 2. izreke."

4. UPUTA O PRAVNOM LIJEKU:
"UPUTA O PRAVNOM LIJEKU: Protiv ovog rješenja ne može se izjaviti žalba, ali se može pokrenuti upravni spor. Upravni spor pokreće se tužbom u roku od 30 dana od dana dostave rješenja. Tužba se podnosi ${nadlezniSudHint} neposredno u pisanom obliku, usmeno na zapisnik ili se šalje poštom odnosno dostavlja elektronički."

5. POTPIS I DOSTAVNA NAREDBA (na samom dnu):
SEKTORSKI SAVJETNIK
Dino Malbaša, dipl. iur.

DOSTAVITI:
1. Hrvatske vode, VGI za mali sliv [navesti nadležni VGI iz prvostupanjskog rješenja ili "[nadležna VGI]"] - uz cjelokupni spis i dva primjerka rješenja te obvezu dostave rješenja žalitelju;
2. Pismohrana`;
}
