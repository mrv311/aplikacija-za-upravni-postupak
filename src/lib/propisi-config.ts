export interface PropisDef {
  naziv: string;
  kratica: string;
  podrucje:
    | 'Opći upravni propisi'
    | 'Vodno pravo i naknade'
    | 'Gradnja, prostor i ozakonjenje'
    | 'Porezi i pristojbe'
    | 'Građansko, stvarno i zemljišnoknjižno pravo'
    | 'Promet, infrastruktura i posebni propisi';
  tip: 'Zakon' | 'Uredba' | 'Pravilnik' | 'Pravila';
  nn: string;
  izvor: 'zakon.hr' | 'lokalno';
  url?: string;
  lokalnaDatoteka?: string;
  opis?: string;
}

export const PROPISI_LIST: PropisDef[] = [
  // 1. OPĆI UPRAVNI PROPISI
  {
    naziv: 'Zakon o općem upravnom postupku',
    kratica: 'ZUP',
    podrucje: 'Opći upravni propisi',
    tip: 'Zakon',
    nn: 'NN 47/09, 110/21',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/65/zakon-o-opcem-upravnom-postupku',
    opis: 'Temeljni zakon kojim se uređuje postupanje javnopravnih tijela u rješavanju upravnih stvari.'
  },
  {
    naziv: 'Zakon o upravnim sporovima',
    kratica: 'ZUS',
    podrucje: 'Opći upravni propisi',
    tip: 'Zakon',
    nn: 'NN 36/24, 39/26',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/101/zakon-o-upravnim-sporovima',
    lokalnaDatoteka: 'ZUS - PROČIŠĆENI - NOVO.pdf',
    opis: 'Zakon o sudskoj zaštiti prava građana i pravnih osoba protiv pojedinačnih odluka upravnih tijela.'
  },
  {
    naziv: 'Uredba o uredskom poslovanju',
    kratica: 'UUP',
    podrucje: 'Opći upravni propisi',
    tip: 'Uredba',
    nn: 'NN 75/21',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/c/podzakonski-propis/49213/nn-75-2021-%282.7.2021.%29%2C-uredba-o-uredskom-poslovanju',
    lokalnaDatoteka: 'Uredba o uredskom poslovanju NN 75_2021.docx',
    opis: 'Pravila evidentiranja, primanja, raspoređivanja i otpreme akata u tijelima državne uprave.'
  },
  {
    naziv: 'Uredba o Tarifi upravnih pristojbi',
    kratica: 'UTUP',
    podrucje: 'Opći upravni propisi',
    tip: 'Uredba',
    nn: 'NN 156/22, 130/25',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/c/podzakonski-propis/55507/nn-156-2022-%2830.12.2022.%29%2C-uredba-o-tarifi-upravnih-pristojbi',
    lokalnaDatoteka: 'Uredba o Tarifi upravnih pristojbi_od 1-9-2021.pdf',
    opis: 'Pristojbene tarife za podneske, rješenja i žalbe u upravnim postupcima.'
  },

  {
    naziv: 'Zakon o sustavu državne uprave',
    kratica: 'ZSDU',
    podrucje: 'Opći upravni propisi',
    tip: 'Zakon',
    nn: 'NN 66/19, 155/23',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/221/zakon-o-sustavu-drzavne-uprave',
    opis: 'Ustrojstvo, ovlasti i načela rada tijela državne uprave te upravni i inspekcijski nadzor.'
  },
  {
    naziv: 'Zakon o pravu na pristup informacijama',
    kratica: 'ZPPI',
    podrucje: 'Opći upravni propisi',
    tip: 'Zakon',
    nn: 'NN 25/13, 85/15, 69/22',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/126/zakon-o-pravu-na-pristup-informacijama',
    opis: 'Ostvarivanje prava na pristup informacijama i ponovnu uporabu informacija tijela javne vlasti.'
  },
  {
    naziv: 'Jedinstvena metodološko-nomotehnička pravila za izradu akata koje donosi Hrvatski sabor',
    kratica: 'JMNP',
    podrucje: 'Opći upravni propisi',
    tip: 'Pravila',
    nn: 'NN 74/15',
    izvor: 'lokalno',
    url: 'https://narodne-novine.nn.hr/clanci/sluzbeni/2015_07_74_1410.html',
    opis: 'Službena pravno-metodološka i nomotehnička pravila za izradu zakona, uredbi, pravilnika i drugih propisa RH (struktura, preambula, članci, jezik, navođenje, prijelazne i završne odredbe).'
  },
  {
    naziv: 'Zakon o instrumentima politike boljih propisa',
    kratica: 'ZIPBP',
    podrucje: 'Opći upravni propisi',
    tip: 'Zakon',
    nn: 'NN 155/23',
    izvor: 'lokalno',
    url: 'https://narodne-novine.nn.hr/clanci/sluzbeni/2023_12_155_2360.html',
    opis: 'Uređuje instrumente politike boljih propisa (planiranje zakonodavnih aktivnosti, procjena učinaka propisa, vrednovanje propisa i savjetovanje s javnošću), postupak primjene i nadležnost Ureda za zakonodavstvo.'
  },
  {
    naziv: 'Uredba o metodologiji i postupku provedbe instrumenata politike boljih propisa',
    kratica: 'U-MPBP',
    podrucje: 'Opći upravni propisi',
    tip: 'Uredba',
    nn: 'NN 19/24',
    izvor: 'lokalno',
    url: 'https://narodne-novine.nn.hr/clanci/sluzbeni/2024_02_19_303.html',
    opis: 'Provedbena uredba uz ZIPBP: metodološki koraci, sadržaj obrazaca (Prilozi 1.–6.: zakonodavne aktivnosti, PUP, vrednovanje, savjetovanje s javnošću) te opis poslova i kompetencija koordinatora i službenika.'
  },

  // 2. VODNO PRAVO I NAKNADE
  {
    naziv: 'Zakon o vodama',
    kratica: 'ZOV',
    podrucje: 'Vodno pravo i naknade',
    tip: 'Zakon',
    nn: 'NN 66/19, 84/21, 47/23',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/124/zakon-o-vodama',
    opis: 'Uređuje pravni status voda, vodnog dobra i vodnih građevina te upravljanje vodama.'
  },
  {
    naziv: 'Zakon o financiranju vodnoga gospodarstva',
    kratica: 'ZFVG',
    podrucje: 'Vodno pravo i naknade',
    tip: 'Zakon',
    nn: 'NN 153/09, 90/11, 56/13, 154/14, 119/15, 120/16, 127/17, 66/19, 36/24',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/238/zakon-o-financiranju-vodnoga-gospodarstva',
    opis: 'Izvori financiranja vodnoga gospodarstva, vodne naknade, obveznici, osnovice i obračun.'
  },
  {
    naziv: 'Zakon o vodnim uslugama',
    kratica: 'ZVU',
    podrucje: 'Vodno pravo i naknade',
    tip: 'Zakon',
    nn: 'NN 66/19',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/2105/zakon-o-vodnim-uslugama',
    lokalnaDatoteka: 'Zakon--o-vodnim-uslugama.pdf',
    opis: 'Obavljanje javne vodoopskrbe i javne odvodnje te institucionalni okvir pružatelja.'
  },
  {
    naziv: 'Uredba o visini naknade za uređenje voda',
    kratica: 'U-NUV',
    podrucje: 'Vodno pravo i naknade',
    tip: 'Uredba',
    nn: 'NN 82/10, 108/13',
    izvor: 'lokalno',
    lokalnaDatoteka: 'Uredba o visini naknade za uređenje voda - pročišćeni tekst - 82_10 i 108_13.pdf',
    opis: 'Visina, korekcijski koeficijenti i zone za obračun naknade za uređenje voda.'
  },
  {
    naziv: 'Pravilnik o obračunu i naplati naknade za uređenje voda',
    kratica: 'P-NUV',
    podrucje: 'Vodno pravo i naknade',
    tip: 'Pravilnik',
    nn: 'NN 83/10, 126/13',
    izvor: 'lokalno',
    lokalnaDatoteka: 'Pravilnik o obračunu i naplati naknade za uređenje voda - pročišćeni tekst - 83_10 i 126_13.pdf',
    opis: 'Postupak obračuna, dostava podataka iz komunalnih evidencija i naplata NUV-a.'
  },
  {
    naziv: 'Uredba o visini naknade za zaštitu voda',
    kratica: 'U-NZZV',
    podrucje: 'Vodno pravo i naknade',
    tip: 'Uredba',
    nn: 'NN 82/10, 83/12, 151/13, 116/18, 33/24',
    izvor: 'lokalno',
    lokalnaDatoteka: 'Uredba-o-visini-naknade-za-zaštitu-voda.pdf',
    opis: 'Visina naknade za zaštitu voda i korekcijski koeficijenti prema onečišćenju.'
  },

  // 3. GRADNJA, PROSTOR I OZAKONJENJE
  {
    naziv: 'Zakon o gradnji',
    kratica: 'ZG',
    podrucje: 'Gradnja, prostor i ozakonjenje',
    tip: 'Zakon',
    nn: 'NN 155/25',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/690/zakon-o-gradnji',
    opis: 'Projektiranje, građenje, uporaba i održavanje građevina te građevinske dozvole.'
  },
  {
    naziv: 'Zakon o komunalnom gospodarstvu',
    kratica: 'ZKG',
    podrucje: 'Gradnja, prostor i ozakonjenje',
    tip: 'Zakon',
    nn: 'NN 68/18, 110/18, 32/20, 145/24',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/319/zakon-o-komunalnom-gospodarstvu',
    opis: 'Komunalne djelatnosti, komunalna naknada i komunalni doprinos jedinica lokalne samouprave.'
  },
  {
    naziv: 'Zakon o postupanju s nezakonito izgrađenim zgradama',
    kratica: 'ZPNIZ',
    podrucje: 'Gradnja, prostor i ozakonjenje',
    tip: 'Zakon',
    nn: 'NN 86/12, 143/13, 65/17, 14/19, 48/26',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/486/zakon-o-postupanju-s-nezakonito-izgradenim-zgradama',
    opis: 'Uvjeti i postupak ozakonjenja (legalizacije) zgrada te obračun vodnoga doprinosa.'
  },
  {
    naziv: 'Pravilnik o načinu obračuna površine i obujma u projektima zgrada',
    kratica: 'P-POVRŠINA',
    podrucje: 'Gradnja, prostor i ozakonjenje',
    tip: 'Pravilnik',
    nn: 'NN 90/10, 111/10, 55/12',
    izvor: 'lokalno',
    opis: 'Način izračuna građevinske (bruto) površine, korisne površine i obujma zgrada te koeficijenti za prostore (čl. 9.a).'
  },
  {
    naziv: 'Pravilnik o jednostavnim i drugim građevinama i radovima',
    kratica: 'P-JEDNOSTAVNE',
    podrucje: 'Gradnja, prostor i ozakonjenje',
    tip: 'Pravilnik',
    nn: 'NN 112/17, 34/18, 36/19, 98/19, 31/20, 74/22, 155/23',
    izvor: 'lokalno',
    opis: 'Jednostavne i druge građevine i radovi koji se mogu graditi odnosno izvoditi bez građevinske dozvole i/ili bez glavnog projekta.'
  },

  // 4. POREZI I PRISTOJBE
  {
    naziv: 'Opći porezni zakon',
    kratica: 'OPZ',
    podrucje: 'Porezi i pristojbe',
    tip: 'Zakon',
    nn: 'NN 115/16, 106/18, 121/19, 32/20, 42/20, 114/22, 152/24, 151/25',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/100/opci-porezni-zakon',
    opis: 'Temeljne odredbe poreznog postupka, zastara prava na utvrđivanje i naplatu te ovrha.'
  },

  // 5. GRAĐANSKO, STVARNO I ZEMLJIŠNOKNJIŽNO PRAVO
  {
    naziv: 'Zakon o obveznim odnosima',
    kratica: 'ZOO',
    podrucje: 'Građansko, stvarno i zemljišnoknjižno pravo',
    tip: 'Zakon',
    nn: 'NN 35/05, 41/08, 125/11, 78/15, 29/18, 126/21, 114/22, 156/22, 155/23, 69/26',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/75/zakon-o-obveznim-odnosima',
    opis: 'Temeljni zakon ugovornog i izvanugovornog obveznog prava: ugovori, naknada štete, zatezne kamate i zastara tražbina.'
  },
  {
    naziv: 'Zakon o vlasništvu i drugim stvarnim pravima',
    kratica: 'ZV',
    podrucje: 'Građansko, stvarno i zemljišnoknjižno pravo',
    tip: 'Zakon',
    nn: 'NN 91/96, 68/98, 137/99, 22/00, 73/00, 129/00, 114/01, 79/06, 141/06, 146/08, 38/09, 153/09, 143/12, 152/14, 81/15, 94/17, 52/25',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/241/zakon-o-vlasnistvu-i-drugim-stvarnim-pravima',
    opis: 'Temeljni zakon stvarnog prava: stjecanje i zaštita vlasništva, susjedska prava, etažiranje, služnosti, založno pravo i posjed.'
  },
  {
    naziv: 'Ovršni zakon',
    kratica: 'OZ',
    podrucje: 'Građansko, stvarno i zemljišnoknjižno pravo',
    tip: 'Zakon',
    nn: 'NN 112/12, 25/13, 93/14, 55/16, 73/17, 131/20, 114/22, 6/24',
    izvor: 'lokalno',
    opis: 'Prisilno ostvarenje tražbina na temelju ovršnih i vjerodostojnih isprava, pljenidba, blokada i osiguranje.'
  },
  {
    naziv: 'Zakon o nasljeđivanju',
    kratica: 'ZN',
    podrucje: 'Građansko, stvarno i zemljišnoknjižno pravo',
    tip: 'Zakon',
    nn: 'NN 48/03, 163/03, 35/05, 127/13, 33/15, 14/19',
    izvor: 'lokalno',
    opis: 'Zakonsko i oporučno nasljeđivanje, ostavinski postupak, pravno sljedništvo i odgovornost nasljednika za dugove ostavitelja (čl. 139).'
  },
  {
    naziv: 'Zakon o zemljišnim knjigama',
    kratica: 'ZZK',
    podrucje: 'Građansko, stvarno i zemljišnoknjižno pravo',
    tip: 'Zakon',
    nn: 'NN 63/19, 128/22, 155/23, 127/24',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/103/zakon-o-zemljisnim-knjigama',
    opis: 'Uređenje, vođenje i osnivanje zemljišnih knjiga, upisi, tabularne isprave i elektroničko poslovanje.'
  },
  {
    naziv: 'Zemljišnoknjižni poslovnik',
    kratica: 'ZKP-POSLOVNIK',
    podrucje: 'Građansko, stvarno i zemljišnoknjižno pravo',
    tip: 'Pravilnik',
    nn: 'NN 81/97, 109/02, 123/02, 153/02, 14/05, 60/10',
    izvor: 'lokalno',
    opis: 'Pravilnik o unutarnjem ustroju, vođenju zemljišnih knjiga i obavljanju drugih poslova u zemljišnoknjižnim odjelima sudova.'
  },

  // 6. PROMET, INFRASTRUKTURA I POSEBNI PROPISI
  {
    naziv: 'Zakon o zračnom prometu',
    kratica: 'ZZP',
    podrucje: 'Promet, infrastruktura i posebni propisi',
    tip: 'Zakon',
    nn: 'NN 69/09, 84/11, 54/13, 127/13, 92/14',
    izvor: 'zakon.hr',
    url: 'https://www.zakon.hr/z/177/zakon-o-zracnom-prometu',
    opis: 'Uređuje civilno zrakoplovstvo, pojmove i razvrstavanje aerodroma i zračnih luka, sigurnost i zaštitu zračnog prometa, zaštitu okoliša te nadležnosti Ministarstva i Agencije.'
  }
];

export const PROPISI_MAP: Record<string, PropisDef> = Object.fromEntries(
  PROPISI_LIST.map((p) => [p.naziv, p])
);
