import fs from 'fs/promises';
import path from 'path';
import type { PropisDef } from './propisi-config';

export interface CustomPropisDef extends PropisDef {
  custom: true;
  addedAt: string;
}

export interface StructureEntry {
  naslov?: string;
  struktura?: string;
  dio?: string;
  glava?: string;
  poglavlje?: string;
  odjeljak?: string;
}

const CUSTOM_PROPISI_PATH = path.join(process.cwd(), 'src', 'data', 'custom-propisi.json');
const STRUCTURE_JSON_PATH = path.join(process.cwd(), 'src', 'data', 'propisi-structure.json');

export async function readCustomPropisi(): Promise<CustomPropisDef[]> {
  try {
    const raw = await fs.readFile(CUSTOM_PROPISI_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomPropisDef[]) : [];
  } catch {
    return [];
  }
}

export async function upsertCustomPropis(def: CustomPropisDef): Promise<CustomPropisDef[]> {
  const existing = await readCustomPropisi();
  const filtered = existing.filter((p) => p.naziv !== def.naziv);
  const next = [...filtered, def];
  await fs.mkdir(path.dirname(CUSTOM_PROPISI_PATH), { recursive: true });
  await fs.writeFile(CUSTOM_PROPISI_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

export async function removeCustomPropis(naziv: string): Promise<CustomPropisDef[]> {
  const existing = await readCustomPropisi();
  const next = existing.filter((p) => p.naziv !== naziv);
  await fs.mkdir(path.dirname(CUSTOM_PROPISI_PATH), { recursive: true });
  await fs.writeFile(CUSTOM_PROPISI_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

export async function readPropisiStructure(): Promise<Record<string, Record<string, StructureEntry>>> {
  try {
    const raw = await fs.readFile(STRUCTURE_JSON_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function upsertPropisStructure(
  nazivZakona: string,
  entries: Record<string, StructureEntry>
): Promise<void> {
  const existing = await readPropisiStructure();
  existing[nazivZakona] = entries;
  await fs.mkdir(path.dirname(STRUCTURE_JSON_PATH), { recursive: true });
  await fs.writeFile(STRUCTURE_JSON_PATH, JSON.stringify(existing, null, 2), 'utf-8');
}

export async function removePropisStructure(nazivZakona: string): Promise<void> {
  const existing = await readPropisiStructure();
  if (nazivZakona in existing) {
    delete existing[nazivZakona];
    await fs.writeFile(STRUCTURE_JSON_PATH, JSON.stringify(existing, null, 2), 'utf-8');
  }
}
