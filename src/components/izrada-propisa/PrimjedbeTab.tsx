'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ModalBackdrop } from '@/components/ModalBackdrop';
import {
  Sparkles,
  Download,
  Plus,
  Search,
  Trash2,
  Pencil,
  Check,
  X,
  Loader2,
  FileSpreadsheet,
  Building2,
  BookOpen,
  AlertTriangle,
  CheckCircle2,
  Wand2,
  Scissors,
  Filter,
  UploadCloud,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  MessageSquare,
  Send,
  RotateCcw,
  Zap,
  Brain,
  Scale,
} from 'lucide-react';
import {
  PRIMJEDBA_KATEGORIJE_TIJELA,
  PRIMJEDBA_STATUSI,
  type PrimjedbaItem,
  type PrimjedbaKategorijaTijela,
  type PrimjedbaStatus,
  type PropisDocument,
  type PropisProject,
} from '@/lib/izrada-propisa-types';
import { uploadPropisDocumentsAction } from '@/app/actions/izradaPropisaActions';
import {
  extractPrimjedbeFromDocsAction,
  importExistingPrimjedbeDocxAction,
  splitCombinedPrimjedbaAction,
  refinePrimjedbaResponseChatAction,
  upsertPrimjedbaAction,
  deletePrimjedbaAction,
  clearAllPrimjedbeAction,
} from '@/app/actions/izradaPropisaPrimjedbeActions';
import { articleSortRank } from '@/lib/propis-article-parser';

interface WorkshopMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  modelUsed?: 'flash' | 'pro';
  ragSources?: {
    zakoni: Array<{ naziv_zakona: string; clanak_broj: string }>;
    praksa: Array<{ naziv: string }>;
  };
}

function isSubstantivePrimjedba(item: PrimjedbaItem): boolean {
  const txt = (item.tekstPrimjedbe || '').trim();
  const obr = (item.obrazlozenje || '').trim();
  if (obr.length > 0) return true;
  if (!txt) return false;
  if (
    /^\s*(?:\((?:bez\s+primjedbi|mi[šs]ljenje\s+jo[šs]\s+nije\s+zaprimljeno)[^)]*\)|nema\s+primjedbi\.?|bez\s+primjedbi\.?)\s*$/i.test(
      txt
    )
  ) {
    return false;
  }
  return true;
}

function canSplitCombinedItem(item: PrimjedbaItem): boolean {
  const txt = item.tekstPrimjedbe || '';
  const uzClanakMatches = txt.match(/uz\s+član(?:ak|ke)\s+\d+/gi) || [];
  if (uzClanakMatches.length >= 2) return true;
  return txt.length > 420;
}

function getRemarkPreview(text: string): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= 145) return clean;
  return `${clean.slice(0, 142).trimEnd()}…`;
}

interface BodyVisualTheme {
  cardBorder: string;
  headerBg: string;
  titleText: string;
  avatarBg: string;
  pillClass: string;
  rowIndentBorder: string;
  chevronColor: string;
}

const SUBSTANTIVE_BODY_THEMES: BodyVisualTheme[] = [
  {
    cardBorder: 'border-l-4 border-l-indigo-600 border-indigo-200/80 dark:border-indigo-900/70',
    headerBg: 'bg-indigo-50/75 hover:bg-indigo-100/70 dark:bg-indigo-950/45 dark:hover:bg-indigo-950/70',
    titleText: 'text-indigo-950 dark:text-indigo-100',
    avatarBg: 'bg-indigo-600 text-white',
    pillClass: 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/80 dark:text-indigo-200 dark:border-indigo-800',
    rowIndentBorder: 'border-l-indigo-300 dark:border-l-indigo-800',
    chevronColor: 'text-indigo-600 dark:text-indigo-400',
  },
  {
    cardBorder: 'border-l-4 border-l-teal-600 border-teal-200/80 dark:border-teal-900/70',
    headerBg: 'bg-teal-50/75 hover:bg-teal-100/70 dark:bg-teal-950/45 dark:hover:bg-teal-950/70',
    titleText: 'text-teal-950 dark:text-teal-100',
    avatarBg: 'bg-teal-600 text-white',
    pillClass: 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950/80 dark:text-teal-200 dark:border-teal-800',
    rowIndentBorder: 'border-l-teal-300 dark:border-l-teal-800',
    chevronColor: 'text-teal-600 dark:text-teal-400',
  },
  {
    cardBorder: 'border-l-4 border-l-amber-600 border-amber-200/80 dark:border-amber-900/70',
    headerBg: 'bg-amber-50/75 hover:bg-amber-100/70 dark:bg-amber-950/40 dark:hover:bg-amber-950/65',
    titleText: 'text-amber-950 dark:text-amber-100',
    avatarBg: 'bg-amber-600 text-white',
    pillClass: 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-800',
    rowIndentBorder: 'border-l-amber-300 dark:border-l-amber-800',
    chevronColor: 'text-amber-600 dark:text-amber-400',
  },
  {
    cardBorder: 'border-l-4 border-l-violet-600 border-violet-200/80 dark:border-violet-900/70',
    headerBg: 'bg-violet-50/75 hover:bg-violet-100/70 dark:bg-violet-950/45 dark:hover:bg-violet-950/70',
    titleText: 'text-violet-950 dark:text-violet-100',
    avatarBg: 'bg-violet-600 text-white',
    pillClass: 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/80 dark:text-violet-200 dark:border-violet-800',
    rowIndentBorder: 'border-l-violet-300 dark:border-l-violet-800',
    chevronColor: 'text-violet-600 dark:text-violet-400',
  },
  {
    cardBorder: 'border-l-4 border-l-emerald-600 border-emerald-200/80 dark:border-emerald-900/70',
    headerBg: 'bg-emerald-50/75 hover:bg-emerald-100/70 dark:bg-emerald-950/45 dark:hover:bg-emerald-950/70',
    titleText: 'text-emerald-950 dark:text-emerald-100',
    avatarBg: 'bg-emerald-600 text-white',
    pillClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-800',
    rowIndentBorder: 'border-l-emerald-300 dark:border-l-emerald-800',
    chevronColor: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    cardBorder: 'border-l-4 border-l-rose-600 border-rose-200/80 dark:border-rose-900/70',
    headerBg: 'bg-rose-50/75 hover:bg-rose-100/70 dark:bg-rose-950/40 dark:hover:bg-rose-950/65',
    titleText: 'text-rose-950 dark:text-rose-100',
    avatarBg: 'bg-rose-600 text-white',
    pillClass: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/80 dark:text-rose-200 dark:border-rose-800',
    rowIndentBorder: 'border-l-rose-300 dark:border-l-rose-800',
    chevronColor: 'text-rose-600 dark:text-rose-400',
  },
  {
    cardBorder: 'border-l-4 border-l-cyan-600 border-cyan-200/80 dark:border-cyan-900/70',
    headerBg: 'bg-cyan-50/75 hover:bg-cyan-100/70 dark:bg-cyan-950/45 dark:hover:bg-cyan-950/70',
    titleText: 'text-cyan-950 dark:text-cyan-100',
    avatarBg: 'bg-cyan-600 text-white',
    pillClass: 'bg-cyan-100 text-cyan-800 border-cyan-200 dark:bg-cyan-950/80 dark:text-cyan-200 dark:border-cyan-800',
    rowIndentBorder: 'border-l-cyan-300 dark:border-l-cyan-800',
    chevronColor: 'text-cyan-600 dark:text-cyan-400',
  },
  {
    cardBorder: 'border-l-4 border-l-orange-600 border-orange-200/80 dark:border-orange-900/70',
    headerBg: 'bg-orange-50/75 hover:bg-orange-100/70 dark:bg-orange-950/40 dark:hover:bg-orange-950/65',
    titleText: 'text-orange-950 dark:text-orange-100',
    avatarBg: 'bg-orange-600 text-white',
    pillClass: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/80 dark:text-orange-200 dark:border-orange-800',
    rowIndentBorder: 'border-l-orange-300 dark:border-l-orange-800',
    chevronColor: 'text-orange-600 dark:text-orange-400',
  },
];

const MUTED_BODY_THEME: BodyVisualTheme = {
  cardBorder: 'border-l-4 border-l-slate-300 dark:border-l-slate-700 border-slate-200 dark:border-slate-800',
  headerBg: 'bg-slate-50/70 hover:bg-slate-100/80 dark:bg-slate-900/80 dark:hover:bg-slate-800/70',
  titleText: 'text-slate-600 dark:text-slate-400',
  avatarBg: 'bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-200',
  pillClass: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  rowIndentBorder: 'border-l-slate-200 dark:border-l-slate-700',
  chevronColor: 'text-slate-400',
};

const ARTICLE_GROUP_THEME: BodyVisualTheme = {
  cardBorder: 'border-l-4 border-l-slate-800 dark:border-l-slate-300 border-slate-200 dark:border-slate-800',
  headerBg: 'bg-slate-100/80 hover:bg-slate-200/60 dark:bg-slate-800/70 dark:hover:bg-slate-800',
  titleText: 'text-slate-900 dark:text-white',
  avatarBg: 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900',
  pillClass: 'bg-slate-200 text-slate-800 border-slate-300 dark:bg-slate-700 dark:text-slate-100 dark:border-slate-600',
  rowIndentBorder: 'border-l-slate-300 dark:border-l-slate-700',
  chevronColor: 'text-slate-700 dark:text-slate-300',
};

function getBodyMonogram(name: string): string {
  const lower = (name || '').toLowerCase();
  if (lower.includes('ured za zakonodavstv')) return 'UZZ';
  if (lower.includes('udruga gradova')) return 'UG';
  if (lower.includes('zajednica općin')) return 'HZO';
  if (lower.includes('zajednica županij')) return 'HZŽ';
  if (lower.includes('mora, prometa') || lower.includes('mmpi')) return 'MMPI';
  if (lower.includes('financij')) return 'MFIN';
  if (lower.includes('gospodarstv') && lower.includes('ministarstv')) return 'MINGO';
  if (lower.includes('poljoprivred')) return 'MPŠR';
  if (lower.includes('prostorn') && lower.includes('graditelj')) return 'MPGI';
  if (lower.includes('vanjskih i europskih')) return 'MVEP';
  if (lower.includes('hrvatske vode')) return 'HV';
  if (lower.includes('obrane')) return 'MORH';
  if (lower.includes('unutarnjih poslova')) return 'MUP';
  if (lower.includes('pravosuđa')) return 'MPUDT';
  if (lower.includes('zdravstva')) return 'MIZ';
  if (lower.includes('znanosti')) return 'MZOM';
  if (lower.includes('kulture')) return 'MKM';
  if (lower.includes('turizma')) return 'MINTS';
  if (lower.includes('rada,')) return 'MROSP';
  if (lower.includes('branitelja')) return 'MHB';
  if (lower.includes('demografije')) return 'MDU';
  const stop = new Set(['u', 'i', 'za', 'od', 'na', 'o', 'te', 'republike', 'hrvatske', 'vlade', 'rh']);
  const letters = (name || '')
    .split(/[\s,–-]+/)
    .map((w) => w.replace(/[^a-zA-ZčćžšđČĆŽŠĐ]/g, ''))
    .filter((w) => w.length > 0 && !stop.has(w.toLowerCase()))
    .slice(0, 3)
    .map((w) => w[0].toUpperCase())
    .join('');
  return letters || 'TD';
}

interface PrimjedbeTabProps {
  project: PropisProject;
  documents: PropisDocument[];
  primjedbe: PrimjedbaItem[];
  onPrimjedbeChange: (items: PrimjedbaItem[]) => void;
  onDocumentsChange?: (docs: PropisDocument[]) => void;
  onRefresh?: () => void;
}

const STATUS_BADGE: Record<PrimjedbaStatus, string> = {
  'Prihvaća se':
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  'Djelomično se prihvaća':
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  'Ne prihvaća se':
    'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  'Prima se na znanje':
    'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  'Na razmatranju':
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export function PrimjedbeTab({
  project,
  documents,
  primjedbe,
  onPrimjedbeChange,
  onDocumentsChange,
  onRefresh,
}: PrimjedbeTabProps) {
  const [groupBy, setGroupBy] = useState<'clanak' | 'tijelo'>('tijelo');
  const [statusFilter, setStatusFilter] = useState<'sve' | PrimjedbaStatus>('sve');
  const [tijeloFilter, setTijeloFilter] = useState<string>('sve');
  const [onlySubstantive, setOnlySubstantive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Harmonika (accordion) stanje: grupe + pojedinačne stavke
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());

  // Modal: Izravni upload novog mišljenja (PDF/DOCX) + AI OCR + automatsko izdvajanje
  const [uploadOpinionOpen, setUploadOpinionOpen] = useState(false);
  const [uploadOpinionFiles, setUploadOpinionFiles] = useState<File[]>([]);
  const [uploadOpinionSender, setUploadOpinionSender] = useState('');
  const [uploadOpinionAutoOcr, setUploadOpinionAutoOcr] = useState(true);
  const [uploadOpinionAutoExtract, setUploadOpinionAutoExtract] = useState(true);
  const [uploadOpinionModel, setUploadOpinionModel] = useState<'flash' | 'pro'>('flash');
  const [uploadingOpinionStage, setUploadingOpinionStage] = useState<string | null>(null);
  const [uploadOpinionDrag, setUploadOpinionDrag] = useState(false);
  const opinionFileInputRef = useRef<HTMLInputElement | null>(null);

  // Modal: AI izdvajanje iz mišljenja
  const [aiExtractOpen, setAiExtractOpen] = useState(false);
  const [selectedOpinionIds, setSelectedOpinionIds] = useState<Set<string>>(new Set());
  const [extractModel, setExtractModel] = useState<'flash' | 'pro'>('flash');
  const [extracting, setExtracting] = useState(false);

  // Modal: Uvoz Word tablice (lokalno + opcija pametnog AI razdvajanja spojenih ćelija)
  const [docxImportOpen, setDocxImportOpen] = useState(false);
  const [selectedTableDocId, setSelectedTableDocId] = useState('');
  const [smartAiSplit, setSmartAiSplit] = useState(true);
  const [skipEmptyRows, setSkipEmptyRows] = useState(true);
  const [importingDocx, setImportingDocx] = useState(false);

  // Modal: Ručni unos / uređivanje primjedbe
  const [editModal, setEditModal] = useState<{
    id?: string;
    tijelo: string;
    kategorijaTijela: PrimjedbaKategorijaTijela;
    clanakOznaka: string;
    tekstPrimjedbe: string;
    status: PrimjedbaStatus;
    obrazlozenje: string;
    predlozenaIzmjena: string;
    pravnaReferenca: string;
  } | null>(null);
  const [savingItem, setSavingItem] = useState(false);

  // Per-row AI razvrstavanje i zadana razina AI agenta (Flash vs Pro)
  const [defaultAiModel, setDefaultAiModel] = useState<'flash' | 'pro'>('flash');
  const [splittingId, setSplittingId] = useState<string | null>(null);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [includeClanakCol, setIncludeClanakCol] = useState(true);

  // Modal: Interaktivna „AI radionica odgovora” za pojedinu primjedbu (razgovor + izbor Flash/Pro + živi nacrt)
  const [workshopItem, setWorkshopItem] = useState<PrimjedbaItem | null>(null);
  const [workshopModel, setWorkshopModel] = useState<'flash' | 'pro'>('flash');
  const [workshopDirection, setWorkshopDirection] = useState<'auto' | PrimjedbaStatus>('auto');
  const [workshopDraft, setWorkshopDraft] = useState<{
    status: PrimjedbaStatus;
    obrazlozenje: string;
    predlozenaIzmjena: string;
    pravnaReferenca: string;
  }>({
    status: 'Na razmatranju',
    obrazlozenje: '',
    predlozenaIzmjena: '',
    pravnaReferenca: '',
  });
  const [workshopMessages, setWorkshopMessages] = useState<WorkshopMessage[]>([]);
  const [workshopInput, setWorkshopInput] = useState('');
  const [workshopLoading, setWorkshopLoading] = useState(false);
  const [workshopSaving, setWorkshopSaving] = useState(false);
  const [workshopError, setWorkshopError] = useState<string | null>(null);
  const [workshopShowFullRemark, setWorkshopShowFullRemark] = useState(false);
  const workshopChatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (workshopItem) {
      workshopChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [workshopMessages, workshopLoading, workshopItem]);

  const opinionDocs = useMemo(
    () =>
      documents
        .filter((d) => d.uloga === 'misljenje' && !d.needsOcr)
        .sort((a, b) => {
          const rank = (d: PropisDocument) =>
            d.statusVerzije === 'zadnja' ? 0 : d.statusVerzije === 'starija' ? 2 : 1;
          const rDiff = rank(a) - rank(b);
          if (rDiff !== 0) return rDiff;
          return (b.datumVerzije || b.createdAt).localeCompare(a.datumVerzije || a.createdAt);
        }),
    [documents]
  );

  const scannedOpinionDocs = useMemo(
    () => documents.filter((d) => d.uloga === 'misljenje' && d.needsOcr),
    [documents]
  );

  const candidateTableDocs = useMemo(
    () =>
      documents
        .filter(
          (d) =>
            (d.uloga === 'popratni_akt' || d.uloga === 'misljenje') &&
            (d.ekstenzija === 'docx' || /tablica/i.test(d.naziv) || (d.htmlTablesCount || 0) > 0)
        )
        .sort((a, b) => {
          const aTab = a.serijaId === 'tablica_primjedbi' ? 0 : 1;
          const bTab = b.serijaId === 'tablica_primjedbi' ? 0 : 1;
          if (aTab !== bTab) return aTab - bTab;
          const aZad = a.statusVerzije === 'zadnja' ? 0 : a.statusVerzije === 'starija' ? 2 : 1;
          const bZad = b.statusVerzije === 'zadnja' ? 0 : b.statusVerzije === 'starija' ? 2 : 1;
          if (aZad !== bZad) return aZad - bZad;
          return (b.datumVerzije || b.createdAt).localeCompare(a.datumVerzije || a.createdAt);
        }),
    [documents]
  );

  const uniqueBodies = useMemo(
    () => Array.from(new Set(primjedbe.map((p) => p.tijelo))).sort((a, b) => a.localeCompare(b, 'hr')),
    [primjedbe]
  );

  // Dosljedna mapa boja po tijelu: svako tijelo s konkretnim primjedbama dobiva svoju zasebnu boju
  const bodyThemeMap = useMemo(() => {
    const map = new Map<string, BodyVisualTheme>();
    const substantiveBodies = uniqueBodies.filter((body) =>
      primjedbe.some((p) => p.tijelo === body && isSubstantivePrimjedba(p))
    );
    substantiveBodies.forEach((body, idx) => {
      map.set(body, SUBSTANTIVE_BODY_THEMES[idx % SUBSTANTIVE_BODY_THEMES.length]);
    });
    for (const body of uniqueBodies) {
      if (!map.has(body)) {
        map.set(body, MUTED_BODY_THEME);
      }
    }
    return map;
  }, [uniqueBodies, primjedbe]);

  const stats = useMemo(() => {
    const s = {
      ukupno: primjedbe.length,
      prihvaceno: 0,
      djelomicno: 0,
      odbijeno: 0,
      znanje: 0,
      razmatranje: 0,
    };
    for (const p of primjedbe) {
      if (p.status === 'Prihvaća se') s.prihvaceno++;
      else if (p.status === 'Djelomično se prihvaća') s.djelomicno++;
      else if (p.status === 'Ne prihvaća se') s.odbijeno++;
      else if (p.status === 'Prima se na znanje') s.znanje++;
      else s.razmatranje++;
    }
    return s;
  }, [primjedbe]);

  const substantiveCount = useMemo(
    () => primjedbe.filter((p) => isSubstantivePrimjedba(p)).length,
    [primjedbe]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return primjedbe.filter((p) => {
      if (onlySubstantive && !isSubstantivePrimjedba(p)) return false;
      if (statusFilter !== 'sve' && p.status !== statusFilter) return false;
      if (tijeloFilter !== 'sve' && p.tijelo !== tijeloFilter) return false;
      if (!q) return true;
      return (
        p.tijelo.toLowerCase().includes(q) ||
        p.clanakOznaka.toLowerCase().includes(q) ||
        p.tekstPrimjedbe.toLowerCase().includes(q) ||
        p.obrazlozenje.toLowerCase().includes(q)
      );
    });
  }, [primjedbe, onlySubstantive, statusFilter, tijeloFilter, searchQuery]);

  const grouped = useMemo(() => {
    const map = new Map<string, PrimjedbaItem[]>();
    for (const item of filtered) {
      const key = groupBy === 'clanak' ? item.clanakOznaka || 'Opće primjedbe' : item.tijelo;
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    const entries = Array.from(map.entries()).map(([key, items]) => {
      const sortedItems = [...items].sort((a, b) => {
        const diff = articleSortRank(a.clanakOznaka) - articleSortRank(b.clanakOznaka);
        if (diff !== 0) return diff;
        return a.tijelo.localeCompare(b.tijelo, 'hr');
      });
      return [key, sortedItems] as [string, PrimjedbaItem[]];
    });
    if (groupBy === 'clanak') {
      entries.sort((a, b) => articleSortRank(a[0]) - articleSortRank(b[0]));
    } else {
      // Po tijelima: tijela sa stvarnim/sadržajnim primjedbama idu na vrh, prazna/"Nema primjedbi" ispod
      entries.sort((a, b) => {
        const aHasSubst = a[1].some((i) => isSubstantivePrimjedba(i));
        const bHasSubst = b[1].some((i) => isSubstantivePrimjedba(i));
        if (aHasSubst !== bHasSubst) return aHasSubst ? -1 : 1;
        return a[0].localeCompare(b[0], 'hr');
      });
    }
    return entries;
  }, [filtered, groupBy]);

  const toggleGroup = (groupTitle: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupTitle)) next.delete(groupTitle);
      else next.add(groupTitle);
      return next;
    });
  };

  const toggleItem = (itemId: string) => {
    setExpandedItems((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const toggleAllItemsInGroup = (items: PrimjedbaItem[]) => {
    const allOpen = items.every((i) => expandedItems.has(i.id));
    setExpandedItems((prev) => {
      const next = new Set(prev);
      for (const i of items) {
        if (allOpen) next.delete(i.id);
        else next.add(i.id);
      }
      return next;
    });
  };

  const allVisibleItemsExpanded = useMemo(
    () => filtered.length > 0 && filtered.every((i) => expandedItems.has(i.id)),
    [filtered, expandedItems]
  );

  const handleToggleExpandAll = () => {
    if (allVisibleItemsExpanded) {
      setExpandedItems(new Set());
    } else {
      setCollapsedGroups(new Set());
      setExpandedItems(new Set(filtered.map((i) => i.id)));
    }
  };

  const handleDirectOpinionUpload = async () => {
    if (uploadOpinionFiles.length === 0) return;
    setFeedback(null);
    setUploadingOpinionStage(
      uploadOpinionAutoOcr
        ? 'Učitavam dokument i provodim AI OCR za eventualne skenirane PDF-ove...'
        : 'Učitavam i lokalno parsiram dokument...'
    );

    const prevIds = new Set(primjedbe.map((p) => p.id));

    const fd = new FormData();
    fd.append('projectId', project.id);
    fd.append('uloga', 'misljenje');
    fd.append('autoOcr', uploadOpinionAutoOcr ? 'true' : 'false');
    if (uploadOpinionSender.trim()) {
      fd.append('posiljatelj', uploadOpinionSender.trim());
    }
    for (const f of uploadOpinionFiles) {
      fd.append('files', f);
    }

    const uploadRes = await uploadPropisDocumentsAction(fd);
    const addedDocs = uploadRes.added || [];
    const upgradedInfo = uploadRes.upgraded || [];
    const skippedInfo = uploadRes.skipped || [];
    const targetDocs =
      uploadRes.resolvedDocs && uploadRes.resolvedDocs.length > 0
        ? uploadRes.resolvedDocs
        : addedDocs;

    if (uploadRes.error || targetDocs.length === 0) {
      setUploadingOpinionStage(null);
      setUploadOpinionOpen(false);
      setFeedback({
        type: 'err',
        text:
          uploadRes.error ||
          (uploadRes.errors && uploadRes.errors.length > 0
            ? uploadRes.errors.join(' | ')
            : 'Nije uspjelo učitavanje odabrane datoteke.'),
      });
      return;
    }

    if (onDocumentsChange) {
      if (uploadRes.allDocs && uploadRes.allDocs.length > 0) {
        onDocumentsChange(uploadRes.allDocs);
      } else {
        const seen = new Set(targetDocs.map((d) => d.id));
        onDocumentsChange([...targetDocs, ...documents.filter((d) => !seen.has(d.id))]);
      }
    }
    if (onRefresh) onRefresh();

    const readableTargets = targetDocs.filter(
      (d) => !d.needsOcr && d.rawText && d.rawText.trim().length > 20
    );

    const statusNotes: string[] = [];
    if (addedDocs.length > 0) statusNotes.push(`novih: ${addedDocs.length}`);
    if (upgradedInfo.length > 0) statusNotes.push(`nadograđeno OCR-om: ${upgradedInfo.length}`);
    if (skippedInfo.length > 0) {
      statusNotes.push(`već u projektu (bez duplikata): ${skippedInfo.length}`);
    }
    const statusSummary = statusNotes.length > 0 ? ` (${statusNotes.join(', ')})` : '';

    if (uploadOpinionAutoExtract && readableTargets.length > 0) {
      setUploadingOpinionStage(
        skippedInfo.length > 0 && addedDocs.length === 0
          ? 'Dokument je već u projektu — AI izdvaja pojedinačne primjedbe po člancima...'
          : 'AI izdvaja pojedinačne primjedbe po člancima i sastavlja prijedloge odgovora...'
      );
      const extractRes = await extractPrimjedbeFromDocsAction({
        projectId: project.id,
        docIds: readableTargets.map((d) => d.id),
        modelPreference: uploadOpinionModel,
      });
      setUploadingOpinionStage(null);

      if (extractRes.error) {
        setUploadOpinionOpen(false);
        setUploadOpinionFiles([]);
        setFeedback({
          type: 'err',
          text: `Dokument je spremljen u projekt${statusSummary}, ali AI izdvajanje primjedbi nije uspjelo: ${extractRes.error}`,
        });
        return;
      }

      if (extractRes.primjedbe) {
        onPrimjedbeChange(extractRes.primjedbe);
        // Automatski otvori novododane primjedbe u harmonici da ih korisnik odmah vidi
        const newlyAdded = extractRes.primjedbe.filter((p) => !prevIds.has(p.id));
        if (newlyAdded.length > 0) {
          setExpandedItems((prev) => {
            const next = new Set(prev);
            newlyAdded.forEach((p) => next.add(p.id));
            return next;
          });
        }
      }

      setUploadOpinionOpen(false);
      setUploadOpinionFiles([]);
      setUploadOpinionSender('');
      setFeedback({
        type: 'ok',
        text: `Obrađeno ${targetDocs.length} mišljenje${statusSummary}${
          uploadRes.ocrCount && uploadRes.ocrCount > 0 ? ' · skenirani PDF pročitan AI OCR-om' : ''
        } i izdvojeno ${extractRes.extractedCount} strukturiranih primjedbi po člancima s prijedlozima odgovora.`,
      });
      return;
    }

    setUploadingOpinionStage(null);
    setUploadOpinionOpen(false);
    setUploadOpinionFiles([]);
    setUploadOpinionSender('');
    setFeedback({
      type: readableTargets.length > 0 ? 'ok' : 'err',
      text:
        readableTargets.length > 0
          ? `${
              skippedInfo.length > 0 && addedDocs.length === 0 && upgradedInfo.length === 0
                ? `Dokument „${readableTargets.map((d) => d.prikazniNaziv).join(', ')}” već postoji u projektu (duplikat preskočen)`
                : `Učitano ${targetDocs.length} mišljenje u projekt${statusSummary}${
                    uploadRes.ocrCount ? ' (AI OCR dovršen)' : ''
                  }`
            }. Možete ga odabrati pod „AI izdvoji iz mišljenja”.`
          : `Dokument je spremljen, ali je skeniran bez čitljivog teksta${
              uploadRes.errors?.length ? `: ${uploadRes.errors.join(' | ')}` : '.'
            }`,
    });
  };

  const handleRunAiExtract = async () => {
    if (selectedOpinionIds.size === 0) return;
    setExtracting(true);
    setFeedback(null);
    const prevIds = new Set(primjedbe.map((p) => p.id));
    const res = await extractPrimjedbeFromDocsAction({
      projectId: project.id,
      docIds: Array.from(selectedOpinionIds),
      modelPreference: extractModel,
    });
    setExtracting(false);
    if (res.error) {
      setFeedback({ type: 'err', text: res.error });
      return;
    }
    if (res.primjedbe) {
      onPrimjedbeChange(res.primjedbe);
      const newlyAdded = res.primjedbe.filter((p) => !prevIds.has(p.id));
      if (newlyAdded.length > 0) {
        setExpandedItems((prev) => {
          const next = new Set(prev);
          newlyAdded.forEach((p) => next.add(p.id));
          return next;
        });
      }
    }
    setAiExtractOpen(false);
    setFeedback({
      type: 'ok',
      text: `AI je uspješno izdvojio ${res.extractedCount} strukturiranih primjedbi po člancima s prijedlozima odgovora.`,
    });
  };

  const handleImportExistingDocx = async () => {
    if (!selectedTableDocId) return;
    setImportingDocx(true);
    setFeedback(null);
    const res = await importExistingPrimjedbeDocxAction(project.id, selectedTableDocId, {
      smartAiSplit,
      skipEmptyRows,
    });
    setImportingDocx(false);
    if (res.error) {
      setFeedback({ type: 'err', text: res.error });
      return;
    }
    if (res.primjedbe) onPrimjedbeChange(res.primjedbe);
    setDocxImportOpen(false);
    const details: string[] = [];
    if (res.splitMegaRowsCount && res.splitMegaRowsCount > 0) {
      details.push(`automatski razvrstano ${res.splitMegaRowsCount} spojenih redaka po člancima`);
    }
    if (res.skippedEmptyCount && res.skippedEmptyCount > 0) {
      details.push(`preskočeno ${res.skippedEmptyCount} praznih redaka`);
    }
    setFeedback({
      type: 'ok',
      text: `Uvezeno ${res.importedCount} primjedbi iz Word tablice${
        details.length > 0 ? ` (${details.join(', ')})` : ''
      }.`,
    });
  };

  const handleSplitCombined = async (item: PrimjedbaItem) => {
    setSplittingId(item.id);
    setFeedback(null);
    const prevIds = new Set(primjedbe.map((p) => p.id));
    const res = await splitCombinedPrimjedbaAction({
      projectId: project.id,
      primjedbaId: item.id,
      modelPreference: defaultAiModel,
    });
    setSplittingId(null);
    if (res.error) {
      setFeedback({ type: 'err', text: res.error });
      return;
    }
    if (res.primjedbe) {
      onPrimjedbeChange(res.primjedbe);
      const newlyAdded = res.primjedbe.filter((p) => !prevIds.has(p.id));
      if (newlyAdded.length > 0) {
        setExpandedItems((prev) => {
          const next = new Set(prev);
          newlyAdded.forEach((p) => next.add(p.id));
          return next;
        });
      }
    }
    setFeedback({
      type: 'ok',
      text: `Unos „${item.tijelo}” je uspješno razvrstan u ${res.splitCount} zasebnih primjedbi po člancima s 1-na-1 uparenim statusima i odgovorima.`,
    });
  };

  const openAiWorkshop = (item: PrimjedbaItem) => {
    setWorkshopItem(item);
    setWorkshopModel(defaultAiModel);
    setWorkshopDirection(item.status === 'Na razmatranju' ? 'auto' : item.status);
    setWorkshopDraft({
      status: item.status,
      obrazlozenje: item.obrazlozenje || '',
      predlozenaIzmjena: item.predlozenaIzmjena || '',
      pravnaReferenca: item.pravnaReferenca || '',
    });
    setWorkshopMessages([]);
    setWorkshopInput('');
    setWorkshopError(null);
    setWorkshopShowFullRemark(false);
  };

  const handleSendWorkshopPrompt = async (
    customPrompt?: string,
    overrideDirection?: 'auto' | PrimjedbaStatus
  ) => {
    if (!workshopItem || workshopLoading) return;
    const textToSend = (customPrompt ?? workshopInput).trim();
    if (!textToSend) return;

    const effectiveDirection = overrideDirection ?? workshopDirection;
    if (overrideDirection) setWorkshopDirection(overrideDirection);

    const userMsg: WorkshopMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: textToSend,
    };
    const nextHistory = [...workshopMessages, userMsg];
    setWorkshopMessages(nextHistory);
    if (!customPrompt) setWorkshopInput('');
    setWorkshopLoading(true);
    setWorkshopError(null);

    const res = await refinePrimjedbaResponseChatAction({
      projectId: project.id,
      primjedbaId: workshopItem.id,
      modelPreference: workshopModel,
      zeljeniStatus: effectiveDirection,
      userInstruction: textToSend,
      currentDraft: workshopDraft,
      history: workshopMessages.map((m) => ({ role: m.role, content: m.content })),
    });

    setWorkshopLoading(false);

    if (res.error || !res.draft) {
      setWorkshopError(res.error || 'AI agent nije vratio valjan prijedlog.');
      return;
    }

    setWorkshopDraft({
      status: res.draft.status,
      obrazlozenje: res.draft.obrazlozenje,
      predlozenaIzmjena: res.draft.predlozenaIzmjena,
      pravnaReferenca: res.draft.pravnaReferenca,
    });
    setWorkshopMessages((prev) => [
      ...prev,
      {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.komentarSavjetniku || 'Ažurirao sam prijedlog odgovora desno.',
        modelUsed: res.modelUsed,
        ragSources: res.ragSources,
      },
    ]);
  };

  const handleApplyWorkshopDraft = async () => {
    if (!workshopItem) return;
    setWorkshopSaving(true);
    const res = await upsertPrimjedbaAction(project.id, {
      id: workshopItem.id,
      tijelo: workshopItem.tijelo,
      kategorijaTijela: workshopItem.kategorijaTijela,
      clanakOznaka: workshopItem.clanakOznaka,
      tekstPrimjedbe: workshopItem.tekstPrimjedbe,
      status: workshopDraft.status,
      obrazlozenje: workshopDraft.obrazlozenje.trim(),
      predlozenaIzmjena: workshopDraft.predlozenaIzmjena.trim() || undefined,
      pravnaReferenca: workshopDraft.pravnaReferenca.trim() || undefined,
      izvorniDokumentId: workshopItem.izvorniDokumentId,
      izvorniDokumentNaziv: workshopItem.izvorniDokumentNaziv,
      izvorUnosa: workshopItem.izvorUnosa,
    });
    setWorkshopSaving(false);
    if (res.primjedbe) {
      onPrimjedbeChange(res.primjedbe);
      setExpandedItems((prev) => {
        const next = new Set(prev);
        next.add(workshopItem.id);
        return next;
      });
    }
    const savedLabel = `${workshopItem.tijelo} — ${workshopItem.clanakOznaka}`;
    setWorkshopItem(null);
    setFeedback({
      type: 'ok',
      text: `Dorađeni odgovor je spremljen u Tablicu primjedbi (${savedLabel}).`,
    });
  };

  const handleQuickStatusChange = async (item: PrimjedbaItem, nextStatus: PrimjedbaStatus) => {
    const res = await upsertPrimjedbaAction(project.id, {
      ...item,
      status: nextStatus,
    });
    if (res.primjedbe) onPrimjedbeChange(res.primjedbe);
  };

  const handleSaveEditModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModal) return;
    setSavingItem(true);
    const res = await upsertPrimjedbaAction(project.id, {
      id: editModal.id,
      tijelo: editModal.tijelo.trim() || 'Nepoznato tijelo',
      kategorijaTijela: editModal.kategorijaTijela,
      clanakOznaka: editModal.clanakOznaka.trim() || 'Opće primjedbe',
      tekstPrimjedbe: editModal.tekstPrimjedbe.trim(),
      status: editModal.status,
      obrazlozenje: editModal.obrazlozenje.trim(),
      predlozenaIzmjena: editModal.predlozenaIzmjena.trim() || undefined,
      pravnaReferenca: editModal.pravnaReferenca.trim() || undefined,
    });
    setSavingItem(false);
    if (res.primjedbe) onPrimjedbeChange(res.primjedbe);
    setEditModal(null);
  };

  const handleDeleteItem = async (id: string) => {
    const res = await deletePrimjedbaAction(project.id, id);
    if (res.primjedbe) onPrimjedbeChange(res.primjedbe);
  };

  const handleClearAll = async () => {
    if (!confirm('Obrisati SVE unose iz Tablice primjedbi ovog projekta?')) return;
    await clearAllPrimjedbeAction(project.id);
    onPrimjedbeChange([]);
  };

  const handleExportDocx = async () => {
    if (filtered.length === 0) return;
    setExportingDocx(true);
    try {
      const res = await fetch('/api/izrada-propisa/export-docx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'tablica_primjedbi',
          projectName: project.naziv,
          puniNazivAkta: project.puniNazivAkta,
          fazaPostupka: project.fazaPostupka,
          includeClanakColumn: includeClanakCol,
          items: grouped.flatMap(([, list]) => list),
        }),
      });
      if (!res.ok) throw new Error('Greška pri generiranju .docx dokumenta.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Tablica_primjedbi_${project.naziv.replace(/\s+/g, '_')}.docx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Greška pri izvozu.' });
    } finally {
      setExportingDocx(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Statistika + glavne akcije */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold text-slate-800 dark:text-slate-100">
              Ukupno: {stats.ukupno}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-200 dark:border-emerald-800">
              Prihvaćeno: {stats.prihvaceno}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold border border-amber-200 dark:border-amber-800">
              Djelomično: {stats.djelomicno}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-semibold border border-rose-200 dark:border-rose-800">
              Odbijeno: {stats.odbijeno}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold border border-sky-200 dark:border-sky-800">
              Na znanje: {stats.znanje}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold border border-slate-200 dark:border-slate-700">
              Na razmatranju: {stats.razmatranje}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Globalni izbor razine AI agenta za Tablicu primjedbi */}
            <div
              className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-800"
              title="Zadana razina AI agenta za odgovore, razvrstavanje i izdvajanje primjedbi"
            >
              <button
                type="button"
                onClick={() => {
                  setDefaultAiModel('flash');
                  setExtractModel('flash');
                  setUploadOpinionModel('flash');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                  defaultAiModel === 'flash'
                    ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                <Zap className="w-3 h-3" />
                Brzi (Flash)
              </button>
              <button
                type="button"
                onClick={() => {
                  setDefaultAiModel('pro');
                  setExtractModel('pro');
                  setUploadOpinionModel('pro');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                  defaultAiModel === 'pro'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                <Brain className="w-3 h-3" />
                Dubinski (Pro)
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setUploadOpinionFiles([]);
                setUploadOpinionSender('');
                setUploadOpinionModel(defaultAiModel);
                setUploadOpinionOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              Učitaj mišljenje (PDF/DOCX)
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedOpinionIds(new Set(opinionDocs.map((d) => d.id)));
                setExtractModel(defaultAiModel);
                setAiExtractOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI izdvoji iz mišljenja ({opinionDocs.length})
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedTableDocId(candidateTableDocs[0]?.id || '');
                setDocxImportOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Uvezi Word tablicu
            </button>

            <button
              type="button"
              onClick={() =>
                setEditModal({
                  tijelo: '',
                  kategorijaTijela: 'TDU',
                  clanakOznaka: 'Članak 1.',
                  tekstPrimjedbe: '',
                  status: 'Na razmatranju',
                  obrazlozenje: '',
                  predlozenaIzmjena: '',
                  pravnaReferenca: '',
                })
              }
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Ručni unos
            </button>

            <button
              type="button"
              disabled={filtered.length === 0 || exportingDocx}
              onClick={handleExportDocx}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
            >
              {exportingDocx ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Izvezi .docx
            </button>
          </div>
        </div>

        {/* Filtri i grupiranje */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setGroupBy('clanak')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  groupBy === 'clanak'
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                Po člancima
              </button>
              <button
                type="button"
                onClick={() => setGroupBy('tijelo')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  groupBy === 'tijelo'
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                Po tijelima (TDU/UZZ)
              </button>
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'sve' | PrimjedbaStatus)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200"
            >
              <option value="sve">Svi statusi</option>
              {PRIMJEDBA_STATUSI.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={tijeloFilter}
              onChange={(e) => setTijeloFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 max-w-52"
            >
              <option value="sve">Sva tijela / dionici</option>
              {uniqueBodies.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setOnlySubstantive((prev) => !prev)}
              title="Sakrij prazne unose i tijela koja su odgovorila 'Nema primjedbi'"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                onlySubstantive
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              Samo konkretne ({substantiveCount}/{primjedbe.length})
            </button>

            {filtered.length > 0 && (
              <button
                type="button"
                onClick={handleToggleExpandAll}
                title="Otvori ili zatvori sve primjedbe i odgovore u harmonici"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ChevronsUpDown className="w-3.5 h-3.5" />
                {allVisibleItemsExpanded ? 'Zatvori sve' : 'Otvori sve'}
              </button>
            )}

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={includeClanakCol}
                onChange={(e) => setIncludeClanakCol(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Stupac „Članak” u .docx
            </label>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Traži primjedbu ili odgovor..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              />
            </div>

            {primjedbe.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                title="Isprazni cijelu tablicu"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Grupirani harmonika (accordion) prikaz primjedbi */}
      {grouped.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-12 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
            Tablica primjedbi je prazna.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            Možete izravno učitati novo PDF/DOCX mišljenje (uključujući skenirane PDF-ove s automatskim AI OCR-om), izdvojiti primjedbe iz već učitanih mišljenja ili uvesti postojeću Word tablicu primjedbi.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.map(([groupTitle, items], groupIdx) => {
            const isGroupCollapsed = collapsedGroups.has(groupTitle);
            const groupPrih = items.filter((i) => i.status === 'Prihvaća se').length;
            const groupDjel = items.filter((i) => i.status === 'Djelomično se prihvaća').length;
            const groupOdb = items.filter((i) => i.status === 'Ne prihvaća se').length;
            const groupZnanje = items.filter((i) => i.status === 'Prima se na znanje').length;
            const allInGroupOpen = items.every((i) => expandedItems.has(i.id));
            const groupHasSubstantive = items.some((i) => isSubstantivePrimjedba(i));
            const prevGroupHadSubstantive =
              groupIdx > 0 && grouped[groupIdx - 1][1].some((i) => isSubstantivePrimjedba(i));
            const showNonSubstantiveDivider =
              groupBy === 'tijelo' && !groupHasSubstantive && prevGroupHadSubstantive;

            const theme =
              groupBy === 'tijelo'
                ? bodyThemeMap.get(groupTitle) || MUTED_BODY_THEME
                : ARTICLE_GROUP_THEME;
            const groupCategory = groupBy === 'tijelo' ? items[0]?.kategorijaTijela : undefined;

            return (
              <React.Fragment key={groupTitle}>
                {showNonSubstantiveDivider && (
                  <div className="flex items-center gap-3 pt-2 pb-0.5">
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Tijela bez primjedbi / mišljenje još nije dostavljeno
                    </span>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  </div>
                )}

                <div
                  className={`bg-white dark:bg-slate-900 border rounded-2xl overflow-hidden transition-all ${
                    theme.cardBorder
                  } ${groupHasSubstantive ? 'shadow-sm' : 'shadow-none opacity-90'}`}
                >
                  {/* Zaglavlje grupe (razina 1 harmonike — izražen naslov, monogram i boja po tijelu) */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleGroup(groupTitle)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleGroup(groupTitle);
                      }
                    }}
                    className={`px-4 ${
                      groupHasSubstantive ? 'py-3.5' : 'py-2.5'
                    } ${theme.headerBg} ${
                      !isGroupCollapsed ? 'border-b border-slate-200/80 dark:border-slate-800' : ''
                    } flex flex-wrap items-center justify-between gap-2.5 cursor-pointer select-none transition-colors`}
                  >
                    <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                      {isGroupCollapsed ? (
                        <ChevronRight className={`w-4 h-4 shrink-0 ${theme.chevronColor}`} />
                      ) : (
                        <ChevronDown className={`w-4 h-4 shrink-0 ${theme.chevronColor}`} />
                      )}

                      {groupBy === 'tijelo' ? (
                        <span
                          className={`inline-flex items-center justify-center min-w-9 h-7 px-1.5 rounded-lg text-[10.5px] font-extrabold tracking-tight shrink-0 shadow-2xs ${theme.avatarBg}`}
                        >
                          {getBodyMonogram(groupTitle)}
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center justify-center w-7 h-7 rounded-lg shrink-0 ${theme.avatarBg}`}
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                        </span>
                      )}

                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={`${
                            groupHasSubstantive
                              ? 'text-sm sm:text-[15px] font-extrabold tracking-tight'
                              : 'text-xs font-bold'
                          } ${theme.titleText}`}
                        >
                          {groupTitle}
                        </span>

                        {groupCategory && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                            {groupCategory}
                          </span>
                        )}

                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/90 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700">
                          {items.length} {items.length === 1 ? 'primjedba' : 'primjedbi'}
                        </span>

                        {groupPrih > 0 && (
                          <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100/90 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            {groupPrih} prihvaćeno
                          </span>
                        )}
                        {groupDjel > 0 && (
                          <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-amber-100/90 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            {groupDjel} djelomično
                          </span>
                        )}
                        {groupOdb > 0 && (
                          <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-rose-100/90 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                            {groupOdb} odbijeno
                          </span>
                        )}
                        {groupZnanje > 0 && (
                          <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-sky-100/90 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                            {groupZnanje} na znanje
                          </span>
                        )}
                      </div>
                    </div>

                    {!isGroupCollapsed && items.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleAllItemsInGroup(items);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer shrink-0"
                      >
                        <ChevronsUpDown className="w-3 h-3" />
                        {allInGroupOpen ? 'Sažmi stavke' : 'Otvori sve stavke'}
                      </button>
                    )}
                  </div>

                  {/* Lista harmonika stavki unutar grupe (razina 2 harmonike) */}
                  {!isGroupCollapsed && (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {items.map((item, idx) => {
                        const isOpen = expandedItems.has(item.id);
                        const showSplitBtn = canSplitCombinedItem(item);
                        const showCombinedBanner =
                          item.tekstPrimjedbe.length > 900 && item.obrazlozenje.length > 400;
                        const hasAnswer = item.obrazlozenje.trim().length > 0;
                        const itemBodyTheme = bodyThemeMap.get(item.tijelo) || MUTED_BODY_THEME;

                        return (
                          <div
                            key={item.id}
                            className={`transition-colors ${
                              isOpen ? 'bg-slate-50/70 dark:bg-slate-800/30' : 'bg-white dark:bg-slate-900'
                            }`}
                          >
                            {/* Klikabilna harmonika traka pojedinačne primjedbe */}
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => toggleItem(item.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  toggleItem(item.id);
                                }
                              }}
                              className="pl-5 pr-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer select-none"
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                {isOpen ? (
                                  <ChevronDown className={`w-4 h-4 shrink-0 ${theme.chevronColor}`} />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                )}

                                {items.length > 1 && (
                                  <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 tabular-nums shrink-0 w-5">
                                    #{idx + 1}
                                  </span>
                                )}

                                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-md bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 shrink-0 tracking-tight">
                                  {item.clanakOznaka}
                                </span>

                                {groupBy === 'clanak' && (
                                  <span
                                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0 max-w-56 truncate ${itemBodyTheme.pillClass}`}
                                  >
                                    <span className="font-extrabold">
                                      {getBodyMonogram(item.tijelo)}
                                    </span>
                                    <span className="truncate font-semibold">{item.tijelo}</span>
                                  </span>
                                )}

                                <span className="text-[13px] text-slate-700 dark:text-slate-200 truncate min-w-0">
                                  {getRemarkPreview(item.tekstPrimjedbe)}
                                </span>
                              </div>

                              <div
                                className="flex items-center gap-2 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {hasAnswer && (
                                  <span
                                    title="Upisan odgovor / obrazloženje Ministarstva"
                                    className="hidden sm:inline-flex items-center gap-1 text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800"
                                  >
                                    <MessageSquare className="w-2.5 h-2.5" />
                                    Odgovor
                                  </span>
                                )}

                                <select
                                  value={item.status}
                                  onChange={(e) =>
                                    handleQuickStatusChange(item, e.target.value as PrimjedbaStatus)
                                  }
                                  className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border cursor-pointer ${
                                    STATUS_BADGE[item.status]
                                  }`}
                                >
                                  {PRIMJEDBA_STATUSI.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {/* Otvoreni sadržaj harmonike: cijela primjedba + cijeli odgovor + akcije */}
                            {isOpen && (
                              <div className={`pl-6 pr-4 pb-4 pt-3 space-y-3 border-t border-slate-100 dark:border-slate-800/80 ml-4 border-l-2 ${theme.rowIndentBorder}`}>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                                    <span
                                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border ${itemBodyTheme.pillClass}`}
                                    >
                                      {item.tijelo}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10.5px] font-medium">
                                      {item.kategorijaTijela}
                                    </span>
                                    {item.izvorniDokumentNaziv && (
                                      <span className="truncate max-w-xs text-[11px]" title={item.izvorniDokumentNaziv}>
                                        Izvor: {item.izvorniDokumentNaziv}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {showSplitBtn && (
                                      <button
                                        type="button"
                                        disabled={splittingId === item.id}
                                        onClick={() => handleSplitCombined(item)}
                                        title="Automatski razdvoji spojeni unos na pojedinačne primjedbe po člancima i 1-na-1 upari postojeće odgovore"
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                      >
                                        {splittingId === item.id ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <Scissors className="w-3 h-3" />
                                        )}
                                        {splittingId === item.id
                                          ? 'Razvrstavam...'
                                          : 'Razvrstaj po člancima'}
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      disabled={splittingId === item.id}
                                      onClick={() => openAiWorkshop(item)}
                                      title="Otvori interaktivnu AI radionicu: izaberi Flash/Pro agenta, razgovaraj o odgovoru uz Bazu zakona i prakse te spremi tek kad si zadovoljan"
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold cursor-pointer shadow-2xs disabled:opacity-50"
                                    >
                                      <Wand2 className="w-3 h-3" />
                                      AI radionica odgovora
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditModal({
                                          id: item.id,
                                          tijelo: item.tijelo,
                                          kategorijaTijela: item.kategorijaTijela,
                                          clanakOznaka: item.clanakOznaka,
                                          tekstPrimjedbe: item.tekstPrimjedbe,
                                          status: item.status,
                                          obrazlozenje: item.obrazlozenje,
                                          predlozenaIzmjena: item.predlozenaIzmjena || '',
                                          pravnaReferenca: item.pravnaReferenca || '',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Uredi
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteItem(item.id)}
                                      title="Obriši stavku"
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {showCombinedBanner && (
                                  <div className="px-3 py-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/80 text-[11px] text-amber-900 dark:text-amber-200">
                                    Ovaj unos sadrži više spojenih primjedbi i odgovora iz jedne ćelije Word tablice. Kliknite{' '}
                                    <strong>„Razvrstaj po člancima”</strong> da se svaka primjedba automatski odvoji i upari sa svojim točnim statusom i odgovorom.
                                  </div>
                                )}

                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                                  <div className="p-3.5 rounded-xl bg-stone-50/90 dark:bg-slate-800/60 border border-stone-200/90 dark:border-slate-700 space-y-1.5">
                                    <div className="text-[10.5px] font-extrabold uppercase tracking-wider text-stone-500 dark:text-slate-400">
                                      Primjedba / Mišljenje
                                    </div>
                                    <p className="text-[13px] text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                                      {item.tekstPrimjedbe}
                                    </p>
                                  </div>

                                  <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 border-l-4 border-l-emerald-500 space-y-2 shadow-2xs">
                                    <div className="text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                                      Obrazloženje / Odgovor Ministarstva
                                    </div>
                                    <p className="text-[13px] text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                                      {item.obrazlozenje || (
                                        <span className="italic text-slate-400 text-xs">
                                          {item.status === 'Prima se na znanje'
                                            ? 'Nije potreban poseban odgovor (primljeno na znanje / bez primjedbi).'
                                            : 'Još nije upisan odgovor — kliknite „AI radionica odgovora” ili „Uredi”.'}
                                        </span>
                                      )}
                                    </p>
                                    {item.predlozenaIzmjena && (
                                      <div className="pt-2 mt-2 border-t border-slate-200/80 dark:border-slate-800 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/30 p-2.5 rounded-lg">
                                        <strong>Prijedlog izmjene teksta:</strong>{' '}
                                        {item.predlozenaIzmjena}
                                      </div>
                                    )}
                                    {item.pravnaReferenca && (
                                      <div className="text-[11px] text-slate-600 dark:text-slate-300 font-medium pt-0.5">
                                        <span className="font-bold text-slate-500 dark:text-slate-400">
                                          Pravna osnova / praksa:
                                        </span>{' '}
                                        {item.pravnaReferenca}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* MODAL: Interaktivna AI radionica odgovora (razgovor + izbor Flash/Pro + živi uređivi nacrt) */}
      {workshopItem && (
        <ModalBackdrop
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
          disabled={workshopLoading || workshopSaving}
          onClose={() => setWorkshopItem(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Zaglavlje radionice */}
            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Wand2 className="w-4 h-4 text-indigo-600 shrink-0" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    AI radionica odgovora
                  </h3>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                    {workshopItem.clanakOznaka}
                  </span>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate max-w-md">
                    {workshopItem.tijelo}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Razgovarajte s AI agentom o najboljem odgovoru uz Bazu zakona (ZFVG, ZOV, ZZP, JMNP…) i Bazu prakse — u tablicu se sprema tek kad kliknete „Primijeni odgovor”.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Izbor razine AI agenta (Flash vs Pro) */}
                <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-white dark:bg-slate-900">
                  <button
                    type="button"
                    disabled={workshopLoading}
                    onClick={() => setWorkshopModel('flash')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                      workshopModel === 'flash'
                        ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-200'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    <Zap className="w-3 h-3" />
                    Brzi (Flash)
                  </button>
                  <button
                    type="button"
                    disabled={workshopLoading}
                    onClick={() => setWorkshopModel('pro')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                      workshopModel === 'pro'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    <Brain className="w-3 h-3" />
                    Dubinski (Pro)
                  </button>
                </div>

                {/* Smjer odluke */}
                <select
                  value={workshopDirection}
                  onChange={(e) =>
                    setWorkshopDirection(e.target.value as 'auto' | PrimjedbaStatus)
                  }
                  disabled={workshopLoading}
                  className="px-2.5 py-1.5 text-[11px] font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                >
                  <option value="auto">Smjer: AI procjena (auto)</option>
                  {PRIMJEDBA_STATUSI.map((st) => (
                    <option key={st} value={st}>
                      Smjer: {st}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={workshopLoading || workshopSaving}
                  onClick={() => setWorkshopItem(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Glavno tijelo: Lijevo razgovor + kontekst primjedbe | Desno živi uređivi nacrt */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
              {/* LIJEVI STUPAC: Primjedba + Interaktivni razgovor s AI agentom */}
              <div className="lg:col-span-7 flex flex-col min-h-0 bg-slate-50/40 dark:bg-slate-950/30">
                {/* Kontekst izvorne primjedbe */}
                <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Izvorna primjedba ({workshopItem.tijelo})
                    </span>
                    {workshopItem.tekstPrimjedbe.length > 260 && (
                      <button
                        type="button"
                        onClick={() => setWorkshopShowFullRemark((v) => !v)}
                        className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {workshopShowFullRemark ? 'Sažmi' : 'Prikaži cijelu primjedbu'}
                      </button>
                    )}
                  </div>
                  <p
                    className={`text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed ${
                      workshopShowFullRemark ? 'max-h-40 overflow-y-auto' : 'line-clamp-3'
                    }`}
                  >
                    {workshopItem.tekstPrimjedbe}
                  </p>
                </div>

                {/* Razgovor s AI agentom */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {workshopMessages.length === 0 ? (
                    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                      <div className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-indigo-600" />
                        Oblikujte odgovor kroz razgovor s AI savjetnikom
                      </div>
                      <p className="leading-relaxed">
                        Odaberite razinu agenta gore (<strong>Brzi Flash</strong> ili{' '}
                        <strong>Dubinski Pro</strong>), kliknite jednu od brzih uputa ispod ili upišite točno što želite (npr.{' '}
                        <em>
                          „Odbij pozivom na čl. 2. Zakona o zračnom prometu i čl. 20. ZFVG-a”
                        </em>{' '}
                        ili <em>„Prihvati samo jezični dio i predloži novu rečenicu”</em>).
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Svaki krug razgovora ažurira <strong>Živi nacrt odgovora</strong> na desnoj strani, koji možete dodatno ručno doraditi prije klika na <strong>„Primijeni odgovor u tablicu”</strong>.
                      </p>
                    </div>
                  ) : (
                    workshopMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed space-y-2 ${
                            msg.role === 'user'
                              ? 'bg-indigo-600 text-white rounded-br-sm'
                              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-bl-sm shadow-2xs'
                          }`}
                        >
                          {msg.role === 'assistant' && (
                            <div className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                              {msg.modelUsed === 'pro' ? (
                                <>
                                  <Brain className="w-3 h-3" />
                                  Gemini Pro (dubinska analiza)
                                </>
                              ) : (
                                <>
                                  <Zap className="w-3 h-3" />
                                  Gemini Flash (brzi)
                                </>
                              )}
                            </div>
                          )}
                          <p className="whitespace-pre-wrap">{msg.content}</p>
                          {msg.ragSources &&
                            (msg.ragSources.zakoni.length > 0 ||
                              msg.ragSources.praksa.length > 0) && (
                              <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-1">
                                {msg.ragSources.zakoni.slice(0, 5).map((z, i) => (
                                  <span
                                    key={`${z.naziv_zakona}-${z.clanak_broj}-${i}`}
                                    className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800"
                                  >
                                    <Scale className="w-2.5 h-2.5" />
                                    {z.naziv_zakona.length > 32
                                      ? `${z.naziv_zakona.slice(0, 30)}…`
                                      : z.naziv_zakona}{' '}
                                    ({z.clanak_broj})
                                  </span>
                                ))}
                                {msg.ragSources.praksa.length > 0 && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800">
                                    +{msg.ragSources.praksa.length} odluka iz prakse
                                  </span>
                                )}
                              </div>
                            )}
                        </div>
                      </div>
                    ))
                  )}

                  {workshopLoading && (
                    <div className="flex justify-start">
                      <div className="rounded-2xl rounded-bl-sm px-3.5 py-2.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300 flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {workshopModel === 'pro'
                          ? 'Gemini Pro dubinski provjerava zakone, praksu i oblikuje odgovor...'
                          : 'Gemini Flash priprema prijedlog odgovora...'}
                      </div>
                    </div>
                  )}

                  {workshopError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {workshopError}
                    </div>
                  )}
                  <div ref={workshopChatEndRef} />
                </div>

                {/* Brzi 1-klik čipovi + polje za razgovor */}
                <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      {
                        label: 'Predloži odgovor',
                        prompt:
                          'Sastavi cjelovit prijedlog službenog odgovora Ministarstva na ovu primjedbu uz provjeru svih mjerodavnih zakona iz baze i sudske prakse.',
                        dir: undefined as 'auto' | PrimjedbaStatus | undefined,
                      },
                      {
                        label: 'Odbij (zakonski)',
                        prompt:
                          'Odbij ovu primjedbu uz čvrsto pravno i nomotehničko obrazloženje pozivom na točne članke važećih zakona iz baze (ZFVG, ZOV, ZZP, JMNP).',
                        dir: 'Ne prihvaća se' as PrimjedbaStatus,
                      },
                      {
                        label: 'Prihvati + prijedlog članka',
                        prompt:
                          'Prihvati ovu primjedbu, kratko obrazloži prihvaćanje i predloži čistu, nomotehnički ispravnu novu formulaciju odredbe.',
                        dir: 'Prihvaća se' as PrimjedbaStatus,
                      },
                      {
                        label: 'Djelomično prihvati',
                        prompt:
                          'Djelomično prihvati ovu primjedbu: uvaži opravdani jezični ili nomotehnički dio, a pravno argumentirano odbij dio koji nije prihvatljiv.',
                        dir: 'Djelomično se prihvaća' as PrimjedbaStatus,
                      },
                      {
                        label: 'Skrati za Vladu RH',
                        prompt:
                          'Skrati i zgusni trenutni prijedlog odgovora u formalan, jezgrovit stil Tablice primjedbi za Vladu RH bez gubitka ključnih pravnih argumenata.',
                        dir: undefined as 'auto' | PrimjedbaStatus | undefined,
                      },
                    ].map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        disabled={workshopLoading}
                        onClick={() => handleSendWorkshopPrompt(chip.prompt, chip.dir)}
                        className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-slate-700 dark:text-slate-300 hover:text-indigo-700 dark:hover:text-indigo-300 border border-slate-200 dark:border-slate-700 cursor-pointer disabled:opacity-40 transition-colors"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-end gap-2">
                    <textarea
                      rows={2}
                      value={workshopInput}
                      disabled={workshopLoading}
                      onChange={(e) => setWorkshopInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSendWorkshopPrompt();
                        }
                      }}
                      placeholder="Upišite uputu AI agentu (npr. 'Pozovi se na čl. 2. Zakona o zračnom prometu i objasni zašto zadržavamo postojeći pojam…') — Enter za slanje"
                      className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="button"
                      disabled={workshopLoading || !workshopInput.trim()}
                      onClick={() => handleSendWorkshopPrompt()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Pošalji
                    </button>
                  </div>
                </div>
              </div>

              {/* DESNI STUPAC: Živi uređivi nacrt odgovora za Tablicu primjedbi */}
              <div className="lg:col-span-5 flex flex-col min-h-0 bg-white dark:bg-slate-900">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">
                    Živi nacrt odgovora (spreman za tablicu)
                  </span>
                  <button
                    type="button"
                    disabled={workshopLoading || workshopSaving}
                    onClick={() =>
                      setWorkshopDraft({
                        status: workshopItem.status,
                        obrazlozenje: workshopItem.obrazlozenje || '',
                        predlozenaIzmjena: workshopItem.predlozenaIzmjena || '',
                        pravnaReferenca: workshopItem.pravnaReferenca || '',
                      })
                    }
                    title="Vrati izvorni spremljeni tekst iz tablice"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Vrati izvorno
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Status prihvaćenosti
                    </label>
                    <select
                      value={workshopDraft.status}
                      onChange={(e) =>
                        setWorkshopDraft((prev) => ({
                          ...prev,
                          status: e.target.value as PrimjedbaStatus,
                        }))
                      }
                      className={`w-full px-3 py-2 text-xs font-bold rounded-xl border ${
                        STATUS_BADGE[workshopDraft.status]
                      }`}
                    >
                      {PRIMJEDBA_STATUSI.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Obrazloženje / Službeni odgovor Ministarstva (možete i ručno doraditi)
                    </label>
                    <textarea
                      rows={9}
                      value={workshopDraft.obrazlozenje}
                      onChange={(e) =>
                        setWorkshopDraft((prev) => ({
                          ...prev,
                          obrazlozenje: e.target.value,
                        }))
                      }
                      placeholder="Ovdje će se pojaviti prijedlog odgovora AI agenta. Možete ga uređivati i nastaviti razgovor lijevo..."
                      className="w-full px-3 py-2 text-xs leading-relaxed rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Prijedlog izmijenjenog teksta članka (opcionalno)
                    </label>
                    <textarea
                      rows={3}
                      value={workshopDraft.predlozenaIzmjena}
                      onChange={(e) =>
                        setWorkshopDraft((prev) => ({
                          ...prev,
                          predlozenaIzmjena: e.target.value,
                        }))
                      }
                      placeholder="Ako se primjedba prihvaća ili djelomično prihvaća..."
                      className="w-full px-3 py-2 text-xs leading-relaxed rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Pravna osnova / praksa
                    </label>
                    <input
                      type="text"
                      value={workshopDraft.pravnaReferenca}
                      onChange={(e) =>
                        setWorkshopDraft((prev) => ({
                          ...prev,
                          pravnaReferenca: e.target.value,
                        }))
                      }
                      placeholder="npr. čl. 2. ZZP-a, čl. 20. ZFVG-a, čl. 41. JMNP-a"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* Podnožje za potvrdu / odustajanje */}
                <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={workshopSaving}
                    onClick={() => setWorkshopItem(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Odustani
                  </button>
                  <button
                    type="button"
                    disabled={workshopSaving || workshopLoading}
                    onClick={handleApplyWorkshopDraft}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                  >
                    {workshopSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    Primijeni odgovor u tablicu
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {/* MODAL: Izravni upload novog mišljenja (PDF/DOCX) + AI OCR + automatsko izdvajanje primjedbi */}
      {uploadOpinionOpen && (
        <ModalBackdrop
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          disabled={Boolean(uploadingOpinionStage)}
          onClose={() => setUploadOpinionOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <UploadCloud className="w-4 h-4 text-teal-600" />
                Učitaj novo mišljenje (PDF / DOCX) izravno u primjedbe
              </h3>
              <button
                type="button"
                disabled={Boolean(uploadingOpinionStage)}
                onClick={() => setUploadOpinionOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setUploadOpinionDrag(true);
              }}
              onDragLeave={() => setUploadOpinionDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setUploadOpinionDrag(false);
                if (e.dataTransfer.files?.length) {
                  setUploadOpinionFiles(Array.from(e.dataTransfer.files));
                }
              }}
              onClick={() => !uploadingOpinionStage && opinionFileInputRef.current?.click()}
              className={`rounded-xl border-2 border-dashed p-5 text-center cursor-pointer transition-colors ${
                uploadOpinionDrag
                  ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30'
                  : 'border-slate-300 dark:border-slate-700 hover:border-teal-400 bg-slate-50/60 dark:bg-slate-950/40'
              }`}
            >
              <input
                ref={opinionFileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.doc,.txt"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    setUploadOpinionFiles(Array.from(e.target.files));
                  }
                }}
              />
              <UploadCloud className="w-7 h-7 text-teal-600 mx-auto mb-2" />
              {uploadOpinionFiles.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Odabrano datoteka: {uploadOpinionFiles.length}
                  </p>
                  <div className="text-[11px] text-teal-700 dark:text-teal-300 font-medium space-y-0.5">
                    {uploadOpinionFiles.map((f) => (
                      <div key={f.name} className="truncate">
                        {f.name} ({(f.size / 1024).toFixed(0)} KB)
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Povucite PDF/DOCX mišljenje ovdje ili kliknite za odabir s računala
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Podržani i skenirani PDF-ovi bez tekstualnog sloja (automatski AI OCR radi i na web verziji).
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Tijelo / pošiljatelj (opcionalno — automatski se prepoznaje iz teksta)
                </label>
                <input
                  type="text"
                  value={uploadOpinionSender}
                  onChange={(e) => setUploadOpinionSender(e.target.value)}
                  placeholder="npr. Ministarstvo mora, prometa i infrastrukture"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/70 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={uploadOpinionAutoOcr}
                  onChange={(e) => setUploadOpinionAutoOcr(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-teal-600"
                />
                <span className="text-slate-700 dark:text-slate-200 leading-relaxed">
                  <strong>Automatski AI OCR ako je PDF skeniran</strong>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Ako PDF nema ugrađeni tekst, Gemini odmah čita sliku stranica u memoriji (radi i na Vercelu).
                  </span>
                </span>
              </label>

              <div className="p-2.5 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70 space-y-2">
                <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uploadOpinionAutoExtract}
                    onChange={(e) => setUploadOpinionAutoExtract(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-slate-700 dark:text-slate-200 leading-relaxed">
                    <strong>Odmah izdvoji svaku primjedbu po člancima i predloži odgovore (AI)</strong>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Dokument se sprema u „Dokumenti i Nacrt”, a sve jezične/nomotehničke/sadržajne primjedbe odmah ulaze u Tablicu primjedbi.
                    </span>
                  </span>
                </label>

                {uploadOpinionAutoExtract && (
                  <div className="pl-6 flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      AI model:
                    </span>
                    <select
                      value={uploadOpinionModel}
                      onChange={(e) => setUploadOpinionModel(e.target.value as 'flash' | 'pro')}
                      className="px-2 py-1 text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    >
                      <option value="flash">Gemini Flash (brzo)</option>
                      <option value="pro">Gemini Pro (najtemeljitije)</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            {uploadingOpinionStage && (
              <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200 flex items-center gap-2 font-medium">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                {uploadingOpinionStage}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(uploadingOpinionStage)}
                onClick={() => setUploadOpinionOpen(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 cursor-pointer disabled:opacity-40"
              >
                Odustani
              </button>
              <button
                type="button"
                disabled={Boolean(uploadingOpinionStage) || uploadOpinionFiles.length === 0}
                onClick={handleDirectOpinionUpload}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {uploadingOpinionStage ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UploadCloud className="w-4 h-4" />
                )}
                {uploadOpinionAutoExtract ? 'Učitaj i izdvoji primjedbe' : 'Samo učitaj mišljenje'}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {/* MODAL: AI izdvajanje primjedbi iz učitanih mišljenja */}
      {aiExtractOpen && (
        <ModalBackdrop
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClose={() => setAiExtractOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-600" />
                AI izdvajanje primjedbi po člancima + prijedlozi odgovora
              </h3>
              <button
                type="button"
                onClick={() => setAiExtractOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 flex-1">
              {scannedOpinionDocs.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11.5px] text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Imate <strong>{scannedOpinionDocs.length}</strong> skeniranih PDF mišljenja bez pročitanog teksta ({scannedOpinionDocs.map((d) => d.prikazniNaziv).slice(0, 2).join(', ')}). Pokrenite AI OCR u kartici „Dokumenti i Nacrt” ili ih učitajte izravno gumbom <strong>„Učitaj mišljenje (PDF/DOCX)”</strong>.
                  </span>
                </div>
              )}
              {opinionDocs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  U projektu još nema učitanih dokumenata s ulogom <strong>Mišljenja TDU/UZZ/dionika</strong>. Učitajte ih najprije u kartici „Dokumenti i Nacrt”.
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Odaberite mišljenja za analizu ({selectedOpinionIds.size}/{opinionDocs.length}):
                    </span>
                    <select
                      value={extractModel}
                      onChange={(e) => setExtractModel(e.target.value as 'flash' | 'pro')}
                      className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    >
                      <option value="flash">Gemini Flash (brzo)</option>
                      <option value="pro">Gemini Pro (najtemeljitije)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    {opinionDocs.map((doc) => {
                      const checked = selectedOpinionIds.has(doc.id);
                      return (
                        <label
                          key={doc.id}
                          className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-xs cursor-pointer ${
                            checked
                              ? 'bg-indigo-50/50 dark:bg-indigo-950/30 border-indigo-300 dark:border-indigo-800'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = new Set(selectedOpinionIds);
                              if (e.target.checked) next.add(doc.id);
                              else next.delete(doc.id);
                              setSelectedOpinionIds(next);
                            }}
                            className="rounded border-slate-300 text-indigo-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-900 dark:text-white truncate">
                                {doc.prikazniNaziv}
                              </span>
                              {doc.statusVerzije === 'zadnja' && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                  Zadnja verzija
                                </span>
                              )}
                              {doc.statusVerzije === 'starija' && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                                  Raniji ciklus
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {doc.posiljatelj || 'Pošiljatelj će se prepoznati iz teksta'}
                              {doc.datumVerzije ? ` · ${doc.datumVerzije}` : ''} ·{' '}
                              {doc.rawText.length.toLocaleString('hr-HR')} znakova
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAiExtractOpen(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Odustani
              </button>
              <button
                type="button"
                disabled={extracting || selectedOpinionIds.size === 0}
                onClick={handleRunAiExtract}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {extracting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                {extracting ? 'Izdvajam primjedbe...' : 'Pokreni AI izdvajanje'}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {/* MODAL: Uvoz postojeće Word tablice primjedbi */}
      {docxImportOpen && (
        <ModalBackdrop
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClose={() => setDocxImportOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                Uvoz postojeće Word tablice primjedbi
              </h3>
              <button
                type="button"
                onClick={() => setDocxImportOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {candidateTableDocs.length === 0 ? (
              <p className="text-xs text-slate-500">
                U projektu još nema učitane Word tablice primjedbi (npr. <code>3. Tablica sa zaprimljenim primjedbama...FINAL.docx</code>). Uvezite je u kartici „Dokumenti i Nacrt”.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Odaberite dokument s tablicom primjedbi:
                  </label>
                  <select
                    value={selectedTableDocId}
                    onChange={(e) => setSelectedTableDocId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    {candidateTableDocs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.statusVerzije === 'zadnja'
                          ? '[ZADNJA VERZIJA] '
                          : d.statusVerzije === 'starija'
                          ? '[starija] '
                          : ''}
                        {d.prikazniNaziv} (.{d.ekstenzija})
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/70 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smartAiSplit}
                    onChange={(e) => setSmartAiSplit(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-600"
                  />
                  <span className="text-slate-700 dark:text-slate-200 leading-relaxed">
                    <strong>Pametno razvrstaj spojene retke po člancima i upari odgovore (AI)</strong>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Ako je više primjedbi i odgovora istog tijela u jednoj ćeliji (npr. Udruga gradova, UZZ, MMPI), AI ih automatski razdvaja po člancima bez gubitka teksta. Isključite za 100% lokalni uvoz (0 AI).
                    </span>
                  </span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer px-1">
                  <input
                    type="checkbox"
                    checked={skipEmptyRows}
                    onChange={(e) => setSkipEmptyRows(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  Preskoči prazne retke (tijela koja još nisu dostavila mišljenje)
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDocxImportOpen(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Odustani
              </button>
              <button
                type="button"
                disabled={importingDocx || !selectedTableDocId}
                onClick={handleImportExistingDocx}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {importingDocx ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                {importingDocx
                  ? smartAiSplit
                    ? 'Uvozim i razvrstavam...'
                    : 'Uvozim...'
                  : smartAiSplit
                    ? 'Uvezi i razvrstaj'
                    : 'Uvezi lokalno (0 AI)'}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {/* MODAL: Ručni unos / uređivanje primjedbe */}
      {editModal && (
        <ModalBackdrop
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          disabled={savingItem}
          onClose={() => setEditModal(null)}
        >
          <form
            onSubmit={handleSaveEditModal}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editModal.id ? 'Uredi primjedbu i odgovor' : 'Nova primjedba u tablici'}
              </h3>
              <button type="button" onClick={() => setEditModal(null)} className="cursor-pointer">
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Tijelo / dionik *
                </label>
                <input
                  type="text"
                  required
                  value={editModal.tijelo}
                  onChange={(e) => setEditModal({ ...editModal, tijelo: e.target.value })}
                  placeholder="npr. Ured za zakonodavstvo Vlade RH"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Kategorija
                </label>
                <select
                  value={editModal.kategorijaTijela}
                  onChange={(e) =>
                    setEditModal({
                      ...editModal,
                      kategorijaTijela: e.target.value as PrimjedbaKategorijaTijela,
                    })
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  {PRIMJEDBA_KATEGORIJE_TIJELA.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Članak / odredba
                </label>
                <input
                  type="text"
                  value={editModal.clanakOznaka}
                  onChange={(e) => setEditModal({ ...editModal, clanakOznaka: e.target.value })}
                  placeholder="npr. Članak 5. st. 2."
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Prihvaćenost primjedbe
                </label>
                <select
                  value={editModal.status}
                  onChange={(e) =>
                    setEditModal({ ...editModal, status: e.target.value as PrimjedbaStatus })
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  {PRIMJEDBA_STATUSI.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Tekst primjedbe / mišljenja *
              </label>
              <textarea
                rows={4}
                required
                value={editModal.tekstPrimjedbe}
                onChange={(e) => setEditModal({ ...editModal, tekstPrimjedbe: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Obrazloženje (službeni odgovor Ministarstva)
              </label>
              <textarea
                rows={4}
                value={editModal.obrazlozenje}
                onChange={(e) => setEditModal({ ...editModal, obrazlozenje: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Prijedlog izmijenjenog teksta članka (opcionalno)
              </label>
              <textarea
                rows={2}
                value={editModal.predlozenaIzmjena}
                onChange={(e) =>
                  setEditModal({ ...editModal, predlozenaIzmjena: e.target.value })
                }
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditModal(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Odustani
              </button>
              <button
                type="submit"
                disabled={savingItem}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {savingItem && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Spremi stavku
              </button>
            </div>
          </form>
        </ModalBackdrop>
      )}
    </div>
  );
}
