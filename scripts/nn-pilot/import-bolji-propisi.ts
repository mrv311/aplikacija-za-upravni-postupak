import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import fs from 'fs/promises';
import path from 'path';

const TARGETS = [
  {
    kratica: 'ZIPBP',
    naziv: 'Zakon o instrumentima politike boljih propisa',
    nn: 'NN 155/23',
    url: 'https://narodne-novine.nn.hr/clanci/sluzbeni/2023_12_155_2360.html',
  },
  {
    kratica: 'U-MPBP',
    naziv: 'Uredba o metodologiji i postupku provedbe instrumenata politike boljih propisa',
    nn: 'NN 19/24',
    url: 'https://narodne-novine.nn.hr/clanci/sluzbeni/2024_02_19_303.html',
  },
];

async function main() {
  const { fetchPropisFromUrl, embedAndSavePropisToDb } = await import(
    '../../src/lib/propisi-importer'
  );

  for (const t of TARGETS) {
    console.log(`\n=============================================================`);
    console.log(`🏛️ UVOZIM: ${t.naziv} (${t.kratica}, ${t.nn})`);
    console.log(`🌐 Izvor: ${t.url}`);
    console.log(`=============================================================`);

    const parsed = await fetchPropisFromUrl(t.url);
    console.log(`🧩 Raščlanjeno stavki: ${parsed.articles.length}`);
    console.log(
      `   Sekcije: ${[...new Set(parsed.articles.map((a) => a.struktura).filter(Boolean))].join(' | ')}`
    );
    console.log(
      `   Prva: ${parsed.articles[0]?.clanak_broj} (${parsed.articles[0]?.naslov || '-'})`
    );
    console.log(
      `   Zadnja: ${parsed.articles[parsed.articles.length - 1]?.clanak_broj} (${parsed.articles[parsed.articles.length - 1]?.naslov || '-'})`
    );

    // Spremi i u .nn-cache/consolidated/<KRATICA>.json radi dosljednosti s ostalim propisima
    const cachePath = path.resolve('.nn-cache', 'consolidated', `${t.kratica}.json`);
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(
      cachePath,
      JSON.stringify(
        {
          kratica: t.kratica,
          naziv: t.naziv,
          baseNn: t.nn,
          amendmentsNn: [],
          consolidatedAt: new Date().toISOString(),
          articleCount: parsed.articles.length,
          articles: parsed.articles,
        },
        null,
        2
      ),
      'utf-8'
    );

    const { savedCount, deletedCount } = await embedAndSavePropisToDb({
      naziv: t.naziv,
      articles: parsed.articles,
      replaceExisting: true,
    });

    console.log(
      `✅ USPJEH: spremljeno ${savedCount} stavki u Supabase (obrisano prethodnih: ${deletedCount}).`
    );
  }
}

main().catch((err) => {
  console.error('❌ Greška pri uvozu:', err);
  process.exit(1);
});
