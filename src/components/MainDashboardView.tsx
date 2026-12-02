'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Scale,
  Inbox,
  Search,
  RefreshCw,
  AlertTriangle,
  Clock,
  CheckCircle2,
  FileText,
  X,
  ExternalLink,
  Building2,
  User,
  ShieldAlert,
  FolderOpen,
  Sparkles,
  Upload,
  Calendar,
  Check,
  Loader2,
  Link as LinkIcon,
  Plus,
  Pencil,
  Trash2,
  RotateCcw,
  Send,
} from 'lucide-react';
import type { UpravniSpor } from '@/lib/upravni-sporovi';
import { isNaNadleznomPostupku, type EnrichedPredmet } from '@/lib/predmet-meta';
import PredmetiTable from '@/components/PredmetiTable';
import { NadlezniPostupakView } from '@/components/NadlezniPostupakView';
import NewPredmetButton from '@/components/NewPredmetButton';
import OdgovorNaTuzbuModal from '@/components/OdgovorNaTuzbuModal';
import SporDualAnnulmentInfo from '@/components/SporDualAnnulmentInfo';
import EKomunikacijaImportPanel from '@/components/EKomunikacijaImportPanel';
import {
  getUpravniSporoviAction,
  updateSporManualDetailsAction,
  dismissSporAction,
} from '@/app/actions/sporoviActions';

interface MainDashboardViewProps {
  initialSporovi: UpravniSpor[];
  initialPredmeti: EnrichedPredmet[];
  lastModified: string;
  source: 'live' | 'cache';
}

export default function MainDashboardView({
  initialSporovi,
  initialPredmeti,
  lastModified: initLastModified,
  source: initSource,
}: MainDashboardViewProps) {
  // Top-level View Mode: 'zup' (default) or 'sporovi'
  const [mainView, setMainView] = useState<'sporovi' | 'zup'>('zup');
  const [zupSubTab, setZupSubTab] = useState<'u_radu' | 'nadlezni'>('u_radu');

  const { uRaduPredmeti, nadlezniAktivni, zaPoslatiCount } = useMemo(() => {
    const uRadu: EnrichedPredmet[] = [];
    const nadlezni: EnrichedPredmet[] = [];
    let zaPoslati = 0;
    for (const p of initialPredmeti) {
      if (isNaNadleznomPostupku(p)) {
        nadlezni.push(p);
        if (p.nadlezni_postupak_status === 'potrebno_poslati') zaPoslati++;
      } else {
        uRadu.push(p);
      }
    }
    return {
      uRaduPredmeti: uRadu,
      nadlezniAktivni: nadlezni,
      zaPoslatiCount: zaPoslati,
    };
  }, [initialPredmeti]);

  // Sporovi state
  const [sporovi, setSporovi] = useState<UpravniSpor[]>(initialSporovi);
  const [lastModified, setLastModified] = useState(initLastModified);
  const [source, setSource] = useState(initSource);
  const [loading, setLoading] = useState(false);
  const [sporoviSubTab, setSporoviSubTab] = useState<'tablica' | 'radar' | 'uvoz'>('tablica');

  // Filters for Sporovi - default to 'u_radu' (samo predmeti bez presude)
  const [searchQuery, setSearchQuery] = useState('');
  const [sudFilter, setSudFilter] = useState('sve');
  const [statusFilter, setStatusFilter] = useState<
    'sve' | 'u_radu' | 'vus_u_tijeku' | 'hitno' | 'sutnja' | 'troskovi' | 'troskovi_zuto' | 'troskovi_smedje' | 'troskovi_rijeseno' | 'troskovi_sve' | 'rijeseno' | 'uklonjeno'
  >('u_radu');
  const [rjesavateljFilter, setRjesavateljFilter] = useState('sve');
  const [sporoviSort, setSporoviSort] = useState<'novi' | 'stari' | 'rok' | 'stranka' | 'sud'>('novi');
  const [selectedSpor, setSelectedSpor] = useState<UpravniSpor | null>(null);
  const [odgovorModalSpor, setOdgovorModalSpor] = useState<UpravniSpor | null>(null);

  // Ručno uređivanje detalja spora
  const [editingSporId, setEditingSporId] = useState<string | null>(null);
  const [editAktUpIi, setEditAktUpIi] = useState('');
  const [editOdgovor, setEditOdgovor] = useState('');
  const [editPresuda, setEditPresuda] = useState('');
  const [editDatumPresude, setEditDatumPresude] = useState('');
  const [editZalba, setEditZalba] = useState('');
  const [editVus, setEditVus] = useState('');
  const [editRjesavatelj, setEditRjesavatelj] = useState('');
  const [editNapomena, setEditNapomena] = useState('');
  const [editUpIiRjesenje, setEditUpIiRjesenje] = useState('');
  const [editPredmet, setEditPredmet] = useState('');
  const [editIsSutnja, setEditIsSutnja] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editSuccessMsg, setEditSuccessMsg] = useState('');

  // Uklanjanje / Vraćanje spora
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [dismissNotification, setDismissNotification] = useState<{
    spor: UpravniSpor;
    isUndo: boolean;
    text: string;
  } | null>(null);
  const [dismissSuccessMsg, setDismissSuccessMsg] = useState<string>('');

  const handleDismissSpor = async (spor: UpravniSpor, unDismiss = false) => {
    // 1. Trenutni optimistični update u UI-ju (predmet odmah nestaje iz liste i radara)
    setSporovi((prev) =>
      prev.map((s) => {
        if (s.id === spor.id || (spor.poslovniBroj && s.poslovniBroj === spor.poslovniBroj)) {
          return {
            ...s,
            isDismissed: !unDismiss,
            dismissedReason: unDismiss ? undefined : 'Ručno uklonjeno iz evidencije aktivnih sporova',
            hitnost: !unDismiss ? 'rijeseno' : s.hitnost,
            danaDoRoka: !unDismiss ? null : s.danaDoRoka,
            rokDatum: !unDismiss ? null : s.rokDatum,
            rokDatumObj: !unDismiss ? null : s.rokDatumObj,
            fazaOpis: !unDismiss ? 'Ručno uklonjeno iz aktivnih sporova' : s.fazaOpis,
            hasManualOverride: true,
          };
        }
        return s;
      })
    );

    // Ako je bio otvoren u detaljima, zatvori ga
    if (selectedSpor?.id === spor.id || (spor.poslovniBroj && selectedSpor?.poslovniBroj === spor.poslovniBroj)) {
      setSelectedSpor(null);
    }
    setEditingSporId(null);

    const msg = unDismiss
      ? `✓ Predmet ${spor.poslovniBroj || spor.tuzitelj} vraćen je u aktivne sporove!`
      : `✓ Predmet ${spor.poslovniBroj || spor.tuzitelj} uklonjen je iz aktivnih sporova!`;

    setDismissNotification({
      spor,
      isUndo: unDismiss,
      text: msg,
    });
    setDismissSuccessMsg(msg);
    setDismissingId(spor.id);

    // 2. Trajno spremanje u bazu u pozadini
    try {
      const res = await dismissSporAction({
        id: spor.id,
        poslovniBroj: spor.poslovniBroj,
        reason: unDismiss ? undefined : 'Ručno uklonjeno iz evidencije aktivnih sporova',
        unDismiss,
      });

      if (!res.success) {
        console.error('Server dismiss error:', res.error);
        // Vrati stanje natrag ako je server javio grešku
        setSporovi((prev) =>
          prev.map((s) =>
            s.id === spor.id || (spor.poslovniBroj && s.poslovniBroj === spor.poslovniBroj)
              ? { ...s, isDismissed: unDismiss }
              : s
          )
        );
        setDismissNotification(null);
        setDismissSuccessMsg(`⚠️ Došlo je do greške pri spremanju u bazu: ${res.error || 'pokušajte ponovno'}`);
      }
    } catch (err) {
      console.error('Greška pri uklanjanju spora:', err);
      setSporovi((prev) =>
        prev.map((s) =>
          s.id === spor.id || (spor.poslovniBroj && s.poslovniBroj === spor.poslovniBroj)
            ? { ...s, isDismissed: unDismiss }
            : s
        )
      );
      setDismissNotification(null);
      setDismissSuccessMsg(`⚠️ Greška pri povezivanju: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDismissingId(null);
    }
  };

  const startEditingSpor = (spor: UpravniSpor) => {
    setEditingSporId(spor.id);
    setEditAktUpIi(spor.aktUpIiPoPresudi || '');
    setEditOdgovor(spor.odgovorNaTuzbu || '');
    setEditPresuda(spor.presudaTroskovi || '');
    setEditDatumPresude(spor.datumZapPresude || '');
    setEditZalba(spor.zalbaPresuda || '');
    setEditVus(spor.visokiUpravniSud || '');
    setEditRjesavatelj(spor.rjesavatelj || '');
    setEditNapomena(spor.vrijednostNapomena || '');
    setEditUpIiRjesenje(spor.upIiRjesenje || '');
    setEditPredmet(spor.predmet || '');
    setEditIsSutnja(Boolean(spor.isSutnjaUprave));
    setEditSuccessMsg('');
  };

  const handleSaveSporEdit = async (spor: UpravniSpor) => {
    setIsSavingEdit(true);
    try {
      const res = await updateSporManualDetailsAction({
        id: spor.id,
        poslovniBroj: spor.poslovniBroj,
        aktUpIiPoPresudi: editAktUpIi,
        odgovorNaTuzbu: editOdgovor,
        presudaTroskovi: editPresuda,
        datumZapPresude: editDatumPresude,
        zalbaPresuda: editZalba,
        visokiUpravniSud: editVus,
        rjesavatelj: editRjesavatelj,
        vrijednostNapomena: editNapomena,
        upIiRjesenje: editUpIiRjesenje,
        predmet: editPredmet,
        isSutnjaUprave: editIsSutnja,
      });

      if (res.success && res.updatedSpor) {
        const updated = res.updatedSpor;
        setSporovi((prev) =>
          prev.map((s) =>
            s.id === updated.id || (updated.poslovniBroj && s.poslovniBroj === updated.poslovniBroj)
              ? updated
              : s
          )
        );
        setSelectedSpor(updated);
        setEditingSporId(null);
        setEditSuccessMsg(`✓ Zabilješke za predmet ${updated.poslovniBroj || updated.tuzitelj} uspješno spremljene!`);
        setTimeout(() => setEditSuccessMsg(''), 5000);
      }
    } catch (err) {
      console.error('Greška pri spremanju izmjena spora:', err);
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Reload disputes from Excel / overrides
  const handleRefresh = async (forceRefresh = true) => {
    setLoading(true);
    try {
      const res = await getUpravniSporoviAction(forceRefresh);
      if (res.success) {
        setSporovi(res.sporovi);
        setLastModified(res.lastModified);
        setSource(res.source);
      }
    } catch (err) {
      console.error('Error refreshing sporovi:', err);
    } finally {
      setLoading(false);
    }
  };

  // Compute stats
  const stats = useMemo(() => {
    let uTijeku = 0;
    let hitni = 0;
    let sutnjaUprave = 0;
    let presudeni = 0;
    let troskoviZuto = 0; // Žuto u Excelu - čeka nalog
    let troskoviSmedje = 0; // Smeđe u Excelu - poslan nalog
    let troskoviPlaceno = 0; // Plaćeno
    let troskoviRijeseno = 0; // Nalog poslan + Plaćeno (zeleno)
    let troskoviUkupno = 0; // Ukupno s troškovima
    let hitniTroskovi = 0;
    let uklonjeni = 0;
    let predVusrh = 0;
    let cekaOdgovorNaZalbu = 0;

    sporovi.forEach((s) => {
      if (s.isDismissed) {
        uklonjeni++;
        return; // Izuzmi uklonjene iz aktivnih brojača
      }

      if (s.isPredVusrh) {
        predVusrh++;
        if (s.cekaOdgovorNaZalbu) cekaOdgovorNaZalbu++;
      }

      if (s.isPresudeno && !s.cekaAktPoPresudi && !s.isPredVusrh) presudeni++;
      else uTijeku++;

      if (s.isSutnjaUprave) sutnjaUprave++;

      const isHitno = ['isteklo', 'danas', 'kriticno', 'hitno'].includes(s.hitnost);
      const isPendingAction = !s.isPresudeno
        ? !s.isOdgovoreno
        : Boolean(s.cekaAktPoPresudi || s.cekaOdgovorNaZalbu);
      if (isHitno && isPendingAction) {
        hitni++;
      }

      if (s.troskoviInfo?.imaTroskova) {
        troskoviUkupno++;
        if (s.troskoviInfo.status === 'placeno') {
          troskoviPlaceno++;
          troskoviRijeseno++;
        } else if (
          s.troskoviInfo.status === 'poslan_nalog' ||
          s.troskoviInfo.bojaOznake === 'smedje'
        ) {
          troskoviSmedje++;
          troskoviRijeseno++;
        } else {
          troskoviZuto++;
          if (['isteklo', 'danas', 'kriticno', 'hitno'].includes(s.troskoviInfo.hitnost)) {
            hitniTroskovi++;
          }
        }
      }
    });

    return {
      total: sporovi.length,
      uTijeku,
      predVusrh,
      cekaOdgovorNaZalbu,
      hitni,
      sutnjaUprave,
      presudeni,
      troskoviZuto,
      troskoviSmedje,
      troskoviPlaceno,
      troskoviRijeseno,
      troskoviUkupno,
      troskoviZaPlacanje: troskoviZuto,
      hitniTroskovi,
      uklonjeni,
    };
  }, [sporovi]);

  // Unique list of courts and rješavatelji
  const sudoviList = useMemo(() => {
    const set = new Set<string>();
    sporovi.forEach((s) => {
      if (s.sud) set.add(s.sud);
    });
    return Array.from(set).sort();
  }, [sporovi]);

  const rjesavateljiList = useMemo(() => {
    const set = new Set<string>();
    sporovi.forEach((s) => {
      if (s.rjesavatelj) set.add(s.rjesavatelj);
    });
    return Array.from(set).sort();
  }, [sporovi]);

  // Filtered and sorted disputes
  const filteredSporovi = useMemo(() => {
    const hasSearch = !!searchQuery.trim();
    const q = searchQuery.toLowerCase().trim();

    const list = sporovi.filter((s) => {
      if (hasSearch) {
        const matchesText =
          s.tuzitelj.toLowerCase().includes(q) ||
          s.poslovniBroj.toLowerCase().includes(q) ||
          (s.oib && s.oib.includes(q)) ||
          s.upIiRjesenje.toLowerCase().includes(q) ||
          s.rjesavatelj.toLowerCase().includes(q) ||
          s.predmet.toLowerCase().includes(q) ||
          s.sud.toLowerCase().includes(q) ||
          (s.presudaTroskovi && s.presudaTroskovi.toLowerCase().includes(q)) ||
          (s.zalbaPresuda && s.zalbaPresuda.toLowerCase().includes(q)) ||
          (s.visokiUpravniSud && s.visokiUpravniSud.toLowerCase().includes(q)) ||
          (s.aktUpIiPoPresudi && s.aktUpIiPoPresudi.toLowerCase().includes(q)) ||
          (s.vrijednostNapomena && s.vrijednostNapomena.toLowerCase().includes(q)) ||
          (s.troskoviInfo?.iznos && s.troskoviInfo.iznos.toLowerCase().includes(q)) ||
          (s.troskoviInfo?.opis && s.troskoviInfo.opis.toLowerCase().includes(q));

        if (!matchesText) return false;

        // Kad korisnik traži određeni pojam (npr. "Brod Moravice" ili "1250"), ne filtriramo po statusu!
        // Uklonjeni predmeti se ipak skrivaju (osim u filtru "Uklonjeni predmeti").
        if (statusFilter === 'uklonjeno' ? !s.isDismissed : s.isDismissed) return false;
        if (sudFilter !== 'sve' && s.sud !== sudFilter) return false;
        if (rjesavateljFilter !== 'sve' && s.rjesavatelj !== rjesavateljFilter) return false;
        return true;
      }

      if (sudFilter !== 'sve' && s.sud !== sudFilter) return false;
      if (rjesavateljFilter !== 'sve' && s.rjesavatelj !== rjesavateljFilter) return false;

      // Prikaz samo uklonjenih predmeta
      if (statusFilter === 'uklonjeno') {
        return !!s.isDismissed;
      }

      // U svim ostalim redovnim filtrima skrivamo uklonjene predmete
      if (s.isDismissed) return false;

      if (statusFilter === 'u_radu') {
        if (s.isPresudeno && !s.cekaAktPoPresudi && !s.isPredVusrh) return false;
      } else if (statusFilter === 'vus_u_tijeku') {
        if (!s.isPredVusrh) return false;
      } else if (statusFilter === 'hitno') {
        const isPending = !s.isPresudeno
          ? !s.isOdgovoreno
          : Boolean(s.cekaAktPoPresudi || s.cekaOdgovorNaZalbu);
        if (!isPending || !['isteklo', 'danas', 'kriticno', 'hitno'].includes(s.hitnost)) return false;
      } else if (statusFilter === 'sutnja') {
        if (!s.isSutnjaUprave) return false;
      } else if (statusFilter === 'troskovi' || statusFilter === 'troskovi_zuto') {
        // Žuto u Excelu: neplaćeni troškovi / čeka nalog
        if (!s.troskoviInfo?.imaTroskova) return false;
        if (
          s.troskoviInfo.status === 'placeno' ||
          s.troskoviInfo.status === 'poslan_nalog' ||
          s.troskoviInfo.bojaOznake === 'smedje' ||
          s.troskoviInfo.bojaOznake === 'zeleno'
        ) {
          return false;
        }
      } else if (statusFilter === 'troskovi_smedje' || statusFilter === 'troskovi_rijeseno') {
        // Nalog poslan računovodstvu / Plaćeno (zeleno)
        if (!s.troskoviInfo?.imaTroskova) return false;
        const isRijeseno =
          s.troskoviInfo.status === 'poslan_nalog' ||
          s.troskoviInfo.status === 'placeno' ||
          s.troskoviInfo.bojaOznake === 'smedje' ||
          s.troskoviInfo.bojaOznake === 'zeleno';
        if (!isRijeseno) return false;
      } else if (statusFilter === 'troskovi_sve') {
        if (!s.troskoviInfo?.imaTroskova) return false;
      } else if (statusFilter === 'rijeseno') {
        if (!s.isPresudeno || s.cekaAktPoPresudi || s.isPredVusrh) return false;
      }

      return true;
    });

    list.sort((a, b) => {
      if (sporoviSort === 'novi') {
        const aIsCustom = a.id?.startsWith('custom-');
        const bIsCustom = b.id?.startsWith('custom-');
        if (aIsCustom && !bIsCustom) return -1;
        if (!aIsCustom && bIsCustom) return 1;
        return b.rbr - a.rbr;
      }
      if (sporoviSort === 'stari') {
        const aIsCustom = a.id?.startsWith('custom-');
        const bIsCustom = b.id?.startsWith('custom-');
        if (aIsCustom && !bIsCustom) return 1;
        if (!aIsCustom && bIsCustom) return -1;
        return a.rbr - b.rbr;
      }
      if (sporoviSort === 'rok') {
        return (a.danaDoRoka ?? 999) - (b.danaDoRoka ?? 999);
      }
      if (sporoviSort === 'stranka') {
        return a.tuzitelj.localeCompare(b.tuzitelj, 'hr');
      }
      if (sporoviSort === 'sud') {
        return a.sud.localeCompare(b.sud, 'hr');
      }
      return b.rbr - a.rbr;
    });

    return list;
  }, [sporovi, searchQuery, sudFilter, statusFilter, rjesavateljFilter, sporoviSort]);

  // Radar disputes (bez uklonjenih)
  const radarSporovi = useMemo(() => {
    return sporovi
      .filter((s) => {
        if (s.isDismissed) return false;
        if (!['isteklo', 'danas', 'kriticno', 'hitno', 'u_roku'].includes(s.hitnost)) return false;
        if (s.isPresudeno) {
          return Boolean(s.cekaAktPoPresudi || s.cekaOdgovorNaZalbu);
        }
        return !s.isOdgovoreno;
      })
      .sort((a, b) => (a.danaDoRoka ?? 999) - (b.danaDoRoka ?? 999));
  }, [sporovi]);

  const handleImportedSporSaved = async (result: {
    spor: UpravniSpor;
    mode: 'updated' | 'created';
    movedToResolved?: boolean;
  }) => {
    const saved = result.spor;
    setSporovi((prev) => {
      if (result.mode === 'updated') {
        const exists = prev.some(
          (s) => s.id === saved.id || (saved.poslovniBroj && s.poslovniBroj === saved.poslovniBroj)
        );
        if (exists) {
          return prev.map((s) =>
            s.id === saved.id || (saved.poslovniBroj && s.poslovniBroj === saved.poslovniBroj)
              ? saved
              : s
          );
        }
      }
      return [saved, ...prev.filter((s) => s.id !== saved.id && s.poslovniBroj !== saved.poslovniBroj)];
    });
    await handleRefresh(false);
  };

  return (
    <div className="p-4 sm:px-6 sm:py-6 w-full max-w-[1600px] mx-auto space-y-6">
      {/* GLAVNA NAVIGACIJSKA TRAKA: PREDMETI (ZUP) vs SPOROVI (ZUS) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 w-fit">
            <button
              onClick={() => setMainView('zup')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm transition-all cursor-pointer ${
                mainView === 'zup'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-semibold'
              }`}
            >
              <Inbox className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Drugostupanjski predmeti (ZUP)</span>
              <span className="ml-0.5 px-2 py-0.5 rounded-full text-xs tabular-nums bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-semibold border border-blue-200/60 dark:border-blue-800/60">
                {initialPredmeti.length}
              </span>
              {zaPoslatiCount > 0 && (
                <span
                  className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                  title={`${zaPoslatiCount} predmeta čeka slanje na nadležni postupak`}
                />
              )}
            </button>

            <button
              onClick={() => setMainView('sporovi')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm transition-all cursor-pointer ${
                mainView === 'sporovi'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-semibold'
              }`}
            >
              <Scale className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>Upravni sporovi (ZUS)</span>
              <span className="ml-0.5 px-2 py-0.5 rounded-full text-xs tabular-nums bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-semibold border border-indigo-200/60 dark:border-indigo-800/60">
                {sporovi.length}
              </span>
              {radarSporovi.length > 0 && (
                <span
                  className="px-1.5 py-0.5 rounded-full text-2xs font-bold tabular-nums bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-800 flex items-center gap-1"
                  title="Hitni rokovi u upravnim sporovima"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                  {radarSporovi.length} hitno
                </span>
              )}
            </button>
          </div>

          {stats.troskoviZaPlacanje > 0 && (
            <button
              type="button"
              onClick={() => {
                setMainView('sporovi');
                setSporoviSubTab('tablica');
                setStatusFilter('troskovi_zuto');
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 hover:bg-amber-100/80 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/90 dark:border-amber-800/80 flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
              title="Prikaži upravne sporove s dosuđenim troškovima koji čekaju nalog za plaćanje"
            >
              <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
              <span>Troškovi sporova:</span>
              <strong className="font-mono tabular-nums">{stats.troskoviZaPlacanje}</strong>
            </button>
          )}
        </div>

        {mainView === 'sporovi' && (
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setSporoviSubTab(sporoviSubTab === 'uvoz' ? 'tablica' : 'uvoz')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors shadow-2xs cursor-pointer ${
                sporoviSubTab === 'uvoz'
                  ? 'bg-slate-800 hover:bg-slate-900 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white'
              }`}
            >
              {sporoviSubTab === 'uvoz' ? (
                <span>← Natrag na pregled sporova</span>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>+ Uvezi iz e-Komunikacije</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* VIEW 1: UPRAVNI SPOROVI (ZUS) */}
      {mainView === 'sporovi' && (
        <div className="space-y-6 animate-in fade-in-50 duration-200">
          {/* KPI METRIKE */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            <div
              onClick={() => {
                setSporoviSubTab('tablica');
                setStatusFilter('u_radu');
              }}
              className={`cursor-pointer p-3.5 rounded-2xl border transition-all ${
                statusFilter === 'u_radu' && sporoviSubTab === 'tablica'
                  ? 'border-blue-400 bg-blue-50/70 dark:bg-blue-950/40 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-300'
              }`}
            >
              <p className="text-2xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                U radu / Aktivni
              </p>
              <p className="text-2xl font-bold tabular-nums text-blue-950 dark:text-blue-100 mt-1">{stats.uTijeku}</p>
              <p className="text-2xs text-blue-500/80 mt-0.5">aktivni postupci</p>
            </div>

            <div
              onClick={() => {
                setSporoviSubTab('tablica');
                setStatusFilter('vus_u_tijeku');
              }}
              className={`cursor-pointer p-3.5 rounded-2xl border transition-all ${
                statusFilter === 'vus_u_tijeku' && sporoviSubTab === 'tablica'
                  ? 'border-purple-400 bg-purple-50/80 dark:bg-purple-950/50 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-purple-300'
              }`}
            >
              <p className="text-2xs font-bold text-purple-700 dark:text-purple-300 uppercase tracking-wider">
                Pred VUSRH (žalba)
              </p>
              <p className="text-2xl font-bold tabular-nums text-purple-950 dark:text-purple-100 mt-1">{stats.predVusrh}</p>
              <p className="text-2xs text-purple-600 dark:text-purple-400 mt-0.5 font-medium">
                {stats.cekaOdgovorNaZalbu > 0
                  ? `⏳ ${stats.cekaOdgovorNaZalbu} čeka odgovor`
                  : 'žalbeni postupak'}
              </p>
            </div>

            <div
              onClick={() => {
                setSporoviSubTab('radar');
              }}
              className={`cursor-pointer p-3.5 rounded-2xl border transition-all ${
                sporoviSubTab === 'radar'
                  ? 'border-rose-400 bg-rose-50/80 dark:bg-rose-950/50 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-rose-300'
              }`}
            >
              <p className="text-2xs font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                Radar rokova
              </p>
              <p className="text-2xl font-bold tabular-nums text-rose-950 dark:text-rose-100 mt-1">{radarSporovi.length}</p>
              <p className="text-2xs text-rose-600 mt-0.5">
                {radarSporovi.length === 1 ? 'hitna radnja' : 'hitne radnje'}
              </p>
            </div>

            <div
              onClick={() => {
                setSporoviSubTab('tablica');
                setStatusFilter('troskovi_zuto');
              }}
              className={`cursor-pointer p-3.5 rounded-2xl border transition-all ${
                (statusFilter === 'troskovi' || statusFilter === 'troskovi_zuto') && sporoviSubTab === 'tablica'
                  ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/40 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <p className="text-2xs font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                  Troškovi spora
                </p>
                {stats.hitniTroskovi > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-2xs font-bold tabular-nums bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 animate-pulse">
                    {stats.hitniTroskovi} hitno
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                <p className="text-2xl font-bold tabular-nums text-amber-950 dark:text-amber-100">{stats.troskoviZuto}</p>
                <span className="text-2xs font-semibold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800">
                  Čeka nalog
                </span>
              </div>
              <p className="text-2xs text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1.5 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                <span>{stats.troskoviRijeseno} nalog poslan / plaćeno</span>
              </p>
            </div>

            <div
              onClick={() => {
                setSporoviSubTab('tablica');
                setStatusFilter('sutnja');
              }}
              className={`cursor-pointer p-3.5 rounded-2xl border transition-all ${
                statusFilter === 'sutnja' && sporoviSubTab === 'tablica'
                  ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/40 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-300'
              }`}
            >
              <p className="text-2xs font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider">
                Šutnja uprave
              </p>
              <p className="text-2xl font-bold tabular-nums text-amber-950 dark:text-amber-100 mt-1">{stats.sutnjaUprave}</p>
              <p className="text-2xs text-amber-600/80 mt-0.5">čl. 24. ZUS</p>
            </div>

            <div
              onClick={() => {
                setSporoviSubTab('tablica');
                setStatusFilter('rijeseno');
              }}
              className={`cursor-pointer p-3.5 rounded-2xl border transition-all ${
                statusFilter === 'rijeseno' && sporoviSubTab === 'tablica'
                  ? 'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/40 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-300'
              }`}
            >
              <p className="text-2xs font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">
                Presuđeno / Dovršeno
              </p>
              <p className="text-2xl font-bold tabular-nums text-emerald-950 dark:text-emerald-100 mt-1">{stats.presudeni}</p>
              <p className="text-2xs text-emerald-600/80 mt-0.5">arhivirani sporovi</p>
            </div>

            <div
              onClick={() => {
                setSporoviSubTab('tablica');
                setStatusFilter('sve');
              }}
              className={`cursor-pointer p-3.5 rounded-2xl border transition-all ${
                statusFilter === 'sve' && sporoviSubTab === 'tablica'
                  ? 'border-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/40 shadow-xs'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
              }`}
            >
              <p className="text-2xs font-semibold text-slate-500 uppercase tracking-wider">Svi sporovi</p>
              <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-1">{stats.total}</p>
              <p className="text-2xs text-slate-400 mt-0.5">
                {stats.uklonjeni > 0 ? `${stats.uklonjeni} uklonjeno` : 'aktivna evidencija'}
              </p>
            </div>
          </div>

          {/* TABLICA SVIH SPOROVA */}
          {sporoviSubTab === 'tablica' && (
            <div className="space-y-4">
              {/* OBAVIJEST O UKLANJANJU S GUMBOM ZA PONIŠTENJE */}
              {dismissNotification && (
                <div className="p-3 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-semibold flex items-center justify-between shadow-lg animate-in fade-in slide-in-from-top-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
                    <span>{dismissNotification.text}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        handleDismissSpor(dismissNotification.spor, !dismissNotification.isUndo);
                        setDismissNotification(null);
                      }}
                      className="px-2.5 py-1 rounded text-2xs font-bold uppercase tracking-wider bg-white/20 hover:bg-white/30 dark:bg-black/10 dark:hover:bg-black/20 text-white dark:text-slate-900 transition-colors cursor-pointer"
                    >
                      {dismissNotification.isUndo ? 'Ponovno ukloni' : '↩️ Poništi (vrati)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissNotification(null)}
                      className="text-slate-400 hover:text-white dark:hover:text-black p-0.5 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}
              {!dismissNotification && dismissSuccessMsg && (
                <div className="p-3 rounded-xl bg-amber-500 text-white text-xs font-semibold flex items-center justify-between shadow-lg">
                  <span>{dismissSuccessMsg}</span>
                  <button onClick={() => setDismissSuccessMsg('')} className="text-white hover:opacity-80">
                    ✕
                  </button>
                </div>
              )}

              {/* FILTRI I PRETRAGA */}
              <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center justify-between">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Pretraži po tužitelju, OIB-u, posl. broju (npr. Us I-2546/2026), klasi..."
                    className="w-full pl-9 pr-4 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    <option value="u_radu">U radu / Aktivni postupci ({stats.uTijeku})</option>
                    <option value="vus_u_tijeku">⚖️ Pred VUSRH — žalba ({stats.predVusrh})</option>
                    <option value="hitno">Hitni rokovi (odgovori i rješenja) ({stats.hitni})</option>
                    <option value="troskovi_zuto">Troškovi za plaćanje / Čeka nalog ({stats.troskoviZuto})</option>
                    <option value="troskovi_rijeseno">Nalog poslan - plaćeno ({stats.troskoviRijeseno})</option>
                    <option value="troskovi_sve">Svi dosuđeni troškovi ({stats.troskoviUkupno})</option>
                    <option value="sutnja">Šutnja uprave ({stats.sutnjaUprave})</option>
                    <option value="rijeseno">Presuđeno / Završeno ({stats.presudeni})</option>
                    {stats.uklonjeni > 0 && (
                      <option value="uklonjeno">Uklonjeni predmeti ({stats.uklonjeni})</option>
                    )}
                    <option value="sve">Svi sporovi ({stats.total})</option>
                  </select>

                  <select
                    value={sudFilter}
                    onChange={(e) => setSudFilter(e.target.value)}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <option value="sve">Svi upravni sudovi</option>
                    {sudoviList.map((sud) => (
                      <option key={sud} value={sud}>
                        {sud}
                      </option>
                    ))}
                  </select>

                  <select
                    value={rjesavateljFilter}
                    onChange={(e) => setRjesavateljFilter(e.target.value)}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <option value="sve">Svi rješavatelji</option>
                    {rjesavateljiList.map((rj) => (
                      <option key={rj} value={rj}>
                        {rj}
                      </option>
                    ))}
                  </select>

                  {/* Redoslijed / Sortiranje */}
                  <select
                    value={sporoviSort}
                    onChange={(e) => setSporoviSort(e.target.value as any)}
                    className="px-2.5 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-900 dark:text-indigo-200 font-semibold"
                  >
                    <option value="novi">Sort: Najnoviji prvi</option>
                    <option value="stari">Sort: Najstariji prvi</option>
                    <option value="rok">Sort: Po roku (hitno)</option>
                    <option value="stranka">Sort: Tužitelj (A–Ž)</option>
                    <option value="sud">Sort: Sud (A–Ž)</option>
                  </select>
                </div>
              </div>

              {/* TABLICA SPOROVA */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="py-3 px-3 w-12 text-center">#</th>
                        <th className="py-3 px-3">Poslovni broj & Sud</th>
                        <th className="py-3 px-3">Tužitelj</th>
                        <th className="py-3 px-3">Predmet / Pobijani akt</th>
                        <th className="py-3 px-3">Rješavatelj</th>
                        <th className="py-3 px-3">Rok / Radnja</th>
                        <th className="py-3 px-3">Presuda & Troškovi</th>
                        <th className="py-3 px-3 text-right">Radnja</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredSporovi.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center text-slate-400">
                            Nema sporova koji odgovaraju odabranim kriterijima.
                          </td>
                        </tr>
                      ) : (
                        filteredSporovi.map((spor, index) => {
                          const isSelected = selectedSpor?.id === spor.id;
                          return (
                            <React.Fragment key={spor.id}>
                              <tr
                                onClick={() => setSelectedSpor(isSelected ? null : spor)}
                                className={`cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                                  isSelected ? 'bg-indigo-50/70 dark:bg-indigo-950/40 font-medium' : ''
                                } ${spor.isDismissed ? 'opacity-60 bg-slate-50/50 dark:bg-slate-900/40' : ''}`}
                              >
                                <td className="py-3 px-3 text-center text-slate-500 font-mono tabular-nums text-2xs font-bold">
                                  {index + 1}
                                </td>

                                <td className="py-3 px-2.5 font-medium text-slate-900 dark:text-slate-100">
                                  <div className="flex flex-col">
                                    <div className="flex items-center gap-1.5 flex-nowrap">
                                      <span className="font-mono font-bold tabular-nums whitespace-nowrap text-xs px-1.5 py-0.5 rounded bg-indigo-50/80 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/70">
                                        {spor.poslovniBroj || 'Bez broja'}
                                      </span>
                                      {spor.isDismissed && (
                                        <span className="px-1.5 py-0.2 rounded text-3xs font-bold bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200 whitespace-nowrap">
                                          Uklonjeno
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-2xs text-slate-500 dark:text-slate-400 truncate max-w-[160px] mt-0.5">
                                      {spor.sud}
                                    </span>
                                  </div>
                                </td>

                                <td className="py-3 px-2.5 max-w-[200px]">
                                  <div
                                    className="font-medium text-slate-900 dark:text-slate-200 leading-snug line-clamp-2 whitespace-normal break-words"
                                    title={spor.tuzitelj}
                                  >
                                    {spor.tuzitelj}
                                  </div>
                                  {spor.oib && (
                                    <div className="text-2xs text-slate-400 font-mono tabular-nums mt-0.5">OIB: {spor.oib}</div>
                                  )}
                                </td>

                                <td className="py-3 px-3 max-w-[220px]">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {spor.isSutnjaUprave && (
                                      <span className="px-1.5 py-0.5 rounded text-2xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                        Šutnja uprave
                                      </span>
                                    )}
                                    {spor.predmet && (
                                      <span className="px-1.5 py-0.5 rounded text-2xs bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                        {spor.predmet}
                                      </span>
                                    )}
                                  </div>
                                  {spor.isSutnjaUprave &&
                                    spor.povezanoRjesenje?.doneseno &&
                                    !spor.isPresudeno &&
                                    !spor.isOdgovoreno && (
                                      <span
                                        className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded text-2xs font-bold bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800"
                                        title={`Doneseno II. rješenje ${spor.povezanoRjesenje.klasa} — izraditi odgovor na tužbu`}
                                      >
                                        <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                        <span>II. rješenje doneseno • izraditi odgovor</span>
                                      </span>
                                    )}
                                  {spor.upIiRjesenje && !spor.isSutnjaUprave && (
                                    <p className="text-2xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                      {spor.upIiRjesenje}
                                    </p>
                                  )}
                                </td>

                                <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                                  <span className="inline-flex items-center gap-1">
                                    <User className="w-3 h-3 text-slate-400" />
                                    {spor.rjesavatelj || 'Nije dodijeljeno'}
                                  </span>
                                </td>

                                <td className="py-3 px-3">
                                  {spor.isDismissed ? (
                                    <span className="text-2xs text-slate-400 italic">Uklonjeno iz aktivnih</span>
                                  ) : spor.cekaAktPoPresudi ? (
                                    <div className="space-y-1">
                                      <div className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 shadow-2xs">
                                        <div className="flex items-center gap-1 text-2xs font-bold text-rose-700 dark:text-rose-300">
                                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 animate-pulse shrink-0" />
                                          <span>ROK ZA RJEŠENJE PO PRESUDI:</span>
                                        </div>
                                        <p className="text-xs font-black text-rose-900 dark:text-rose-100 mt-0.5">
                                          {spor.rokDatum || 'Hitno'}{' '}
                                          <span className="text-2xs font-bold">
                                            {spor.danaDoRoka === 0
                                              ? '(DANAS ISTJEČE!)'
                                              : spor.danaDoRoka !== null && spor.danaDoRoka !== undefined && spor.danaDoRoka < 0
                                              ? `(ISTEKLO prije ${Math.abs(spor.danaDoRoka)} d)`
                                              : spor.danaDoRoka !== null && spor.danaDoRoka !== undefined
                                              ? `(još ${spor.danaDoRoka} d)`
                                              : ''}
                                          </span>
                                        </p>
                                      </div>
                                      <p className="text-2xs text-slate-500 dark:text-slate-400 truncate max-w-[200px]" title={spor.fazaOpis}>
                                        {spor.aktUpIiPoPresudi ? `Zabilješka: ${spor.aktUpIiPoPresudi}` : 'Čeka se donošenje rješenja'}
                                      </p>
                                      {spor.isOdgovoreno && (
                                        <span className="inline-flex items-center gap-1 text-2xs text-emerald-700 dark:text-emerald-400 font-medium">
                                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                                          Odgovor na tužbu predan sudu
                                        </span>
                                      )}
                                    </div>
                                  ) : spor.cekaOdgovorNaZalbu ? (
                                    <div className="space-y-1">
                                      <div className="p-1.5 rounded-lg bg-purple-50 dark:bg-purple-950/60 border border-purple-300 dark:border-purple-700 shadow-2xs">
                                        <div className="flex items-center gap-1 text-2xs font-bold text-purple-800 dark:text-purple-200">
                                          <Scale className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                                          <span>ROK ZA ODGOVOR NA ŽALBU (VUSRH):</span>
                                        </div>
                                        <p className="text-xs font-black text-purple-950 dark:text-purple-100 mt-0.5">
                                          {spor.rokDatum || 'Hitno'}{' '}
                                          <span className="text-2xs font-bold">
                                            {spor.danaDoRoka === 0
                                              ? '(DANAS ISTJEČE!)'
                                              : spor.danaDoRoka !== null && spor.danaDoRoka !== undefined && spor.danaDoRoka < 0
                                              ? `(ISTEKLO prije ${Math.abs(spor.danaDoRoka)} d)`
                                              : spor.danaDoRoka !== null && spor.danaDoRoka !== undefined
                                              ? `(još ${spor.danaDoRoka} d)`
                                              : ''}
                                          </span>
                                        </p>
                                      </div>
                                      <p className="text-2xs text-slate-500 dark:text-slate-400 truncate max-w-[200px]" title={spor.zalbaPresuda}>
                                        {spor.zalbaPresuda || 'Čeka se odgovor na žalbu'}
                                      </p>
                                    </div>
                                  ) : spor.isPredVusrh ? (
                                    <div className="space-y-1">
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200 border border-purple-300 dark:border-purple-700">
                                        <Scale className="w-3 h-3" />
                                        Pred VUSRH (žalba u tijeku)
                                      </span>
                                      <p
                                        className="text-2xs text-slate-500 dark:text-slate-400 truncate max-w-[190px]"
                                        title={spor.visokiUpravniSud || spor.zalbaPresuda}
                                      >
                                        {spor.visokiUpravniSud ||
                                          (spor.zalbaPresuda && spor.zalbaPresuda.toLowerCase() !== 'da'
                                            ? spor.zalbaPresuda
                                            : 'Čeka se odluka VUSRH')}
                                      </p>
                                    </div>
                                  ) : (
                                    <>
                                      {spor.hitnost === 'isteklo' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                                          <AlertTriangle className="w-3 h-3" />
                                          Isteklo ({Math.abs(spor.danaDoRoka!)} d)
                                        </span>
                                      )}
                                      {spor.hitnost === 'danas' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold bg-rose-600 text-white animate-pulse">
                                          Danas istječe rok!
                                        </span>
                                      )}
                                      {spor.hitnost === 'kriticno' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                                          <Clock className="w-3 h-3 text-rose-600" />
                                          Još {spor.danaDoRoka} dana!
                                        </span>
                                      )}
                                      {spor.hitnost === 'hitno' && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                          <Clock className="w-3 h-3" />
                                          Još {spor.danaDoRoka} d
                                        </span>
                                      )}
                                      {spor.isOdgovoreno && (
                                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                          <CheckCircle2 className="w-3 h-3" />
                                          Odgovoreno
                                        </span>
                                      )}
                                      <p className="text-2xs text-slate-500 dark:text-slate-400 truncate max-w-[180px] mt-0.5">
                                        {spor.odgovorNaTuzbu || 'Nema zabilješke'}
                                      </p>
                                    </>
                                  )}
                                </td>

                                <td className="py-3 px-3 max-w-[240px]">
                                  {/* Istaknuti bedževi za troškove spora - UJEDINJENO U ZELENO */}
                                  {spor.troskoviInfo && spor.troskoviInfo.imaTroskova && (
                                    <div className="mb-1">
                                      {spor.troskoviInfo.status === 'placeno' ||
                                      spor.troskoviInfo.status === 'poslan_nalog' ||
                                      spor.troskoviInfo.bojaOznake === 'smedje' ? (
                                        <span
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-2xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700"
                                          title={spor.troskoviInfo.opis}
                                        >
                                          <Check className="w-3 h-3 shrink-0" />
                                          {spor.troskoviInfo.nalogDatum
                                            ? `Nalog poslan ${spor.troskoviInfo.nalogDatum} - plaćeno`
                                            : spor.troskoviInfo.status === 'poslan_nalog' || spor.troskoviInfo.bojaOznake === 'smedje'
                                            ? 'Nalog poslan - plaćeno'
                                            : 'Plaćeno'}
                                          {spor.troskoviInfo.iznos ? ` (${spor.troskoviInfo.iznos})` : ''}
                                        </span>
                                      ) : (
                                        <span
                                          className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded text-2xs font-bold ${
                                            ['isteklo', 'danas', 'kriticno'].includes(spor.troskoviInfo.hitnost)
                                              ? 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200 border border-rose-400 animate-pulse'
                                              : 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200 border border-amber-400 shadow-2xs'
                                          }`}
                                          title={spor.troskoviInfo.opis}
                                        >
                                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                          <span>
                                            Trošak: {spor.troskoviInfo.iznos || '1.250 EUR'} (ČEKA NALOG)
                                            {spor.troskoviInfo.rokPlacanja && ` (rok: ${spor.troskoviInfo.rokPlacanja})`}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {spor.presudaTroskovi ? (
                                    <div>
                                      <p className="font-medium text-slate-800 dark:text-slate-200 text-xs" title={spor.presudaTroskovi}>
                                        {spor.presudaTroskovi}
                                      </p>
                                      {spor.datumZapPresude && (
                                        <p className="text-2xs text-slate-400">Zaprimljeno: {spor.datumZapPresude}</p>
                                      )}
                                      {spor.isPredVusrh && (
                                        <span
                                          className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded text-2xs font-bold bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200 border border-purple-300 dark:border-purple-700"
                                          title={spor.visokiUpravniSud || spor.zalbaPresuda}
                                        >
                                          ⚖️ Žalba na VUSRH — čeka odluku
                                        </span>
                                      )}
                                      {spor.isVusrhOdluceno && spor.visokiUpravniSud && (
                                        <p
                                          className="text-2xs text-indigo-700 dark:text-indigo-300 font-medium truncate mt-0.5"
                                          title={`VUSRH: ${spor.visokiUpravniSud}`}
                                        >
                                          VUSRH: {spor.visokiUpravniSud}
                                        </p>
                                      )}
                                      {spor.cekaAktPoPresudi && (
                                        <span className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded text-2xs font-bold bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200 border border-amber-300">
                                          <Clock className="w-3 h-3 shrink-0" />
                                          Čeka se novo rješenje
                                        </span>
                                      )}
                                      {!spor.cekaAktPoPresudi && spor.isPonistenoPrvoIDrugo && (
                                        <SporDualAnnulmentInfo spor={spor} variant="badge" />
                                      )}
                                    </div>
                                  ) : !spor.troskoviInfo?.imaTroskova ? (
                                    <span className="text-slate-400 text-2xs">U tijeku</span>
                                  ) : null}
                                </td>

                                <td className="py-3 px-3 text-right">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedSpor(isSelected ? null : spor);
                                    }}
                                    className={`px-2.5 py-1 rounded text-2xs font-semibold transition-colors ${
                                      isSelected
                                        ? 'bg-indigo-600 text-white shadow-2xs'
                                        : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60'
                                    }`}
                                  >
                                    {isSelected ? 'Sakrij ▲' : 'Detalji ▼'}
                                  </button>
                                </td>
                              </tr>

                              {/* INLINE DETALJI DIREKTNO ISPOD KLIKNUTOG SPORA */}
                              {isSelected && (
                                <tr className="bg-slate-50/95 dark:bg-slate-850/95 border-y-2 border-indigo-200 dark:border-indigo-900/60">
                                  <td colSpan={8} className="p-4 sm:p-5">
                                    <div className="space-y-4">
                                      <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
                                        <div className="flex items-center gap-2.5 flex-wrap">
                                          <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                                            {spor.poslovniBroj || 'Bez broja'} — {spor.tuzitelj}
                                          </span>
                                          <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-semibold border border-indigo-200 dark:border-indigo-800">
                                            {spor.sud}
                                          </span>
                                          {spor.oib && (
                                            <span className="text-xs px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 font-mono text-slate-700 dark:text-slate-300">
                                              OIB: {spor.oib}
                                            </span>
                                          )}
                                          {spor.hasManualOverride && (
                                            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 font-medium border border-blue-200 dark:border-blue-800">
                                              <Pencil className="w-3 h-3" />
                                              Ručno evidentirano
                                            </span>
                                          )}
                                          {spor.isDismissed && (
                                            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 font-medium border border-rose-200 dark:border-rose-800">
                                              <Trash2 className="w-3 h-3" />
                                              Uklonjeno iz aktivnih sporova
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex items-center gap-2">
                                          {spor.isDismissed ? (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                handleDismissSpor(spor, true);
                                              }}
                                              disabled={dismissingId === spor.id}
                                              className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg font-semibold bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
                                            >
                                              <RotateCcw className="w-3.5 h-3.5" />
                                              <span>Vrati u aktivne sporove</span>
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                handleDismissSpor(spor, false);
                                              }}
                                              disabled={dismissingId === spor.id}
                                              className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg font-semibold text-rose-600 dark:text-rose-400 bg-rose-50/50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/60 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                                              title="Ukloni ovaj predmet ako je zastario ili nema evidentiran ishod (npr. istekli rok prije više godina)"
                                            >
                                              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                              <span>Ukloni iz aktivnih</span>
                                            </button>
                                          )}

                                          {editingSporId === spor.id ? (
                                            <button
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setEditingSporId(null);
                                              }}
                                              className="text-xs px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                            >
                                              Odustani
                                            </button>
                                          ) : (
                                            <>
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  setOdgovorModalSpor(spor);
                                                }}
                                                className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-2xs cursor-pointer"
                                                title="Sastavi i preuzmi službeni odgovor na tužbu u Word formatu (.docx)"
                                              >
                                                <FileText className="w-3.5 h-3.5 text-white" />
                                                <span>Odgovor na tužbu (.docx)</span>
                                              </button>

                                              <button
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  startEditingSpor(spor);
                                                }}
                                                className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg font-semibold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
                                              >
                                                <Pencil className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                                                <span>Uredi zabilješke / Dodaj rješenje</span>
                                              </button>
                                            </>
                                          )}
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setSelectedSpor(null);
                                              setEditingSporId(null);
                                            }}
                                            className="text-xs px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                          >
                                            Zatvori detalje ✕
                                          </button>
                                        </div>
                                      </div>

                                      {editSuccessMsg && (
                                        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-2">
                                          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                          <span>{editSuccessMsg}</span>
                                        </div>
                                      )}

                                      {editingSporId === spor.id ? (
                                        /* FORMA ZA RUČNO UREĐIVANJE DETALJA SPORA */
                                        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900 shadow-2xs space-y-4">
                                          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                                            <p className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                                              <Pencil className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                                              <span>Uređivanje zabilješki i podataka: {spor.poslovniBroj || spor.tuzitelj}</span>
                                            </p>
                                            <span className="text-2xs text-slate-400">Podaci se trajno spremaju u aplikaciji</span>
                                          </div>

                                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Vrsta spora (kategorija):
                                              </label>
                                              <select
                                                value={editIsSutnja ? 'sutnja' : 'redovni'}
                                                onChange={(e) => setEditIsSutnja(e.target.value === 'sutnja')}
                                                className="w-full px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/30 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-semibold"
                                              >
                                                <option value="redovni">Redovni spor (pobijanje rješenja)</option>
                                                <option value="sutnja">Šutnja uprave (čl. 24. ZUS)</option>
                                              </select>
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                {editIsSutnja ? 'Osnova / Prvostupanjski akt (Klasa):' : 'Pobijani akt / Klasa:'}
                                              </label>
                                              <input
                                                type="text"
                                                value={editUpIiRjesenje}
                                                onChange={(e) => setEditUpIiRjesenje(e.target.value)}
                                                placeholder={
                                                  editIsSutnja
                                                    ? 'npr. Šutnja uprave (I. stupanj: UP/I-325-10/22-04/0005585)'
                                                    : 'npr. KLASA: UP/II-325-08/25-02/...'
                                                }
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                              />
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Pravno područje / Predmet:
                                              </label>
                                              <input
                                                type="text"
                                                value={editPredmet}
                                                onChange={(e) => setEditPredmet(e.target.value)}
                                                placeholder="npr. nuv, vodni doprinos, ozakonjenje"
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                              />
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Akt UP/II po presudi / Novodoneseno rješenje:
                                              </label>
                                              <input
                                                type="text"
                                                value={editAktUpIi}
                                                onChange={(e) => setEditAktUpIi(e.target.value)}
                                                placeholder="npr. Rješenje KLASA: UP/II-361-05/26-01/123 doneseno 15.10.2026."
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium"
                                              />
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Odgovor na tužbu / Status spisa:
                                              </label>
                                              <input
                                                type="text"
                                                value={editOdgovor}
                                                onChange={(e) => setEditOdgovor(e.target.value)}
                                                placeholder="npr. rok 11.11.2026. - 9.11.2026. odgovor u KP"
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                              />
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Presuda suda & Dosuđeni troškovi:
                                              </label>
                                              <input
                                                type="text"
                                                value={editPresuda}
                                                onChange={(e) => setEditPresuda(e.target.value)}
                                                placeholder="npr. Presuda od 10.10.2026. - odbijena tužba ili 1250 eur trošak"
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                              />
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Datum zaprimanja presude:
                                              </label>
                                              <input
                                                type="text"
                                                value={editDatumPresude}
                                                onChange={(e) => setEditDatumPresude(e.target.value)}
                                                placeholder="npr. 12.10.2026."
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                              />
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-purple-800 dark:text-purple-300">
                                                Žalba na presudu (izjavljena žalba / rok za odgovor):
                                              </label>
                                              <input
                                                type="text"
                                                value={editZalba}
                                                onChange={(e) => setEditZalba(e.target.value)}
                                                placeholder="npr. Žalba tužitelja zaprimljena 2.12.2026. — rok za odgovor 17.12.2026."
                                                className="w-full px-3 py-2 rounded-lg border border-purple-300 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/25 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-purple-500"
                                              />
                                              <div className="flex flex-wrap gap-1 pt-0.5">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const todayStr = `${new Date().getDate()}.${new Date().getMonth() + 1}.${new Date().getFullYear()}.`;
                                                    setEditZalba(`Žalba tužitelja zaprimljena ${todayStr}`);
                                                    if (!editVus.trim()) setEditVus(`U tijeku pred VUSRH (žalba od ${todayStr})`);
                                                  }}
                                                  className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200 font-semibold cursor-pointer"
                                                >
                                                  + Žalba tužitelja (danas)
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const todayStr = `${new Date().getDate()}.${new Date().getMonth() + 1}.${new Date().getFullYear()}.`;
                                                    setEditZalba((prev) =>
                                                      prev.trim()
                                                        ? `${prev.trim()} — odgovor na žalbu poslan ${todayStr}`
                                                        : `Odgovor na žalbu poslan ${todayStr}`
                                                    );
                                                  }}
                                                  className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 font-semibold cursor-pointer"
                                                >
                                                  ✓ Odgovor na žalbu poslan
                                                </button>
                                              </div>
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-purple-800 dark:text-purple-300">
                                                Visoki upravni sud RH (VUSRH — Usž broj / faza / odluka):
                                              </label>
                                              <input
                                                type="text"
                                                value={editVus}
                                                onChange={(e) => setEditVus(e.target.value)}
                                                placeholder="npr. U tijeku pred VUSRH ili Usž-1234/2026 — potvrđena presuda"
                                                className="w-full px-3 py-2 rounded-lg border border-purple-300 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/25 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-purple-500"
                                              />
                                              <div className="flex flex-wrap gap-1 pt-0.5">
                                                <button
                                                  type="button"
                                                  onClick={() => setEditVus('U tijeku pred VUSRH (čeka se odluka)')}
                                                  className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200 font-semibold cursor-pointer"
                                                >
                                                  U tijeku pred VUSRH
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const todayStr = `${new Date().getDate()}.${new Date().getMonth() + 1}.${new Date().getFullYear()}.`;
                                                    setEditVus(`${todayStr} potvrđena presuda US`);
                                                  }}
                                                  className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium cursor-pointer"
                                                >
                                                  Potvrđena presuda US
                                                </button>
                                              </div>
                                            </div>

                                            <div className="space-y-1">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Rješavatelj:
                                              </label>
                                              <input
                                                type="text"
                                                value={editRjesavatelj}
                                                onChange={(e) => setEditRjesavatelj(e.target.value)}
                                                placeholder="npr. Dino Malbaša"
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                              />
                                            </div>

                                            <div className="space-y-1 md:col-span-2">
                                              <label className="font-semibold text-slate-700 dark:text-slate-300">
                                                Dodatna zabilješka / Napomena o stanju postupka:
                                              </label>
                                              <textarea
                                                rows={2}
                                                value={editNapomena}
                                                onChange={(e) => {
                                                  const val = e.target.value;
                                                  setEditNapomena(val);
                                                  if (
                                                    /[sš]utnj/i.test(val) &&
                                                    !/nije\s+[sš]utnj|ne\s+radi\s+se\s+o\s+[sš]utnj/i.test(val)
                                                  ) {
                                                    setEditIsSutnja(true);
                                                  }
                                                }}
                                                placeholder="Unesite internu napomenu ili specifičnost spora..."
                                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                              />
                                            </div>
                                          </div>

                                          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                                            <button
                                              type="button"
                                              onClick={() => setEditingSporId(null)}
                                              disabled={isSavingEdit}
                                              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                                            >
                                              Odustani
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleSaveSporEdit(spor)}
                                              disabled={isSavingEdit}
                                              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-colors shadow-2xs cursor-pointer"
                                            >
                                              {isSavingEdit ? (
                                                <>
                                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                  <span>Spremanje...</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Check className="w-3.5 h-3.5" />
                                                  <span>💾 Spremi zabilješku</span>
                                                </>
                                              )}
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="space-y-3">
                                          {/* AUTOMATSKO UPOZORENJE: KOD ŠUTNJE UPRAVE U MEĐUVREMENU JE DONESENO II. RJEŠENJE */}
                                          {spor.isSutnjaUprave &&
                                            spor.povezanoRjesenje?.doneseno &&
                                            !spor.isPresudeno &&
                                            !spor.isOdgovoreno && (
                                              <div className="p-4 rounded-xl bg-gradient-to-r from-emerald-50 via-teal-50 to-indigo-50 dark:from-emerald-950/50 dark:via-teal-950/30 dark:to-indigo-950/40 border-2 border-emerald-400 dark:border-emerald-700 space-y-2 shadow-xs">
                                                <div className="flex items-center justify-between flex-wrap gap-2">
                                                  <div className="flex items-center gap-2">
                                                    <span className="p-1.5 rounded-lg bg-emerald-600 text-white shadow-xs">
                                                      <CheckCircle2 className="w-5 h-5" />
                                                    </span>
                                                    <div>
                                                      <span className="text-xs font-black text-emerald-950 dark:text-emerald-100 uppercase tracking-wide">
                                                        U međuvremenu doneseno drugostupanjsko rješenje — izraditi odgovor na tužbu
                                                      </span>
                                                      <p className="text-2xs text-emerald-800 dark:text-emerald-300">
                                                        Sustav je povezao tužbu zbog šutnje uprave s riješenim ZUP predmetom u evidenciji
                                                      </p>
                                                    </div>
                                                  </div>
                                                  <div className="flex items-center gap-2 flex-wrap">
                                                    <a
                                                      href={`/predmeti/${spor.povezanoRjesenje.predmetId}`}
                                                      onClick={(e) => e.stopPropagation()}
                                                      className="flex items-center gap-1 text-xs px-3 py-1 rounded-lg font-semibold bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-50 transition-colors"
                                                    >
                                                      <ExternalLink className="w-3.5 h-3.5" />
                                                      <span>Otvori ZUP spis</span>
                                                    </a>
                                                    <button
                                                      type="button"
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        setOdgovorModalSpor(spor);
                                                      }}
                                                      className="flex items-center gap-1.5 text-xs px-3 py-1 rounded-lg font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs transition-colors cursor-pointer"
                                                    >
                                                      <FileText className="w-3.5 h-3.5" />
                                                      <span>Sastavi odgovor na tužbu (.docx)</span>
                                                    </button>
                                                  </div>
                                                </div>
                                                <div className="text-xs text-slate-800 dark:text-slate-200 bg-white/80 dark:bg-slate-900/60 p-2.5 rounded-lg border border-emerald-200/80 dark:border-emerald-900/40">
                                                  <p>
                                                    Doneseno drugostupanjsko rješenje:{' '}
                                                    <strong className="text-slate-950 dark:text-white">
                                                      KLASA: {spor.povezanoRjesenje.klasa}
                                                      {spor.povezanoRjesenje.urbroj ? `, URBROJ: ${spor.povezanoRjesenje.urbroj}` : ''}
                                                    </strong>
                                                    {spor.povezanoRjesenje.datumRjesenja
                                                      ? ` od ${spor.povezanoRjesenje.datumRjesenja}`
                                                      : spor.povezanoRjesenje.datumRjesavanjaFormat
                                                      ? ` (${spor.povezanoRjesenje.datumRjesavanjaFormat})`
                                                      : ''}
                                                    {spor.povezanoRjesenje.ishod ? ` — ${spor.povezanoRjesenje.ishod}` : ''}.
                                                  </p>
                                                  <p className="mt-1">
                                                    <strong>Sljedeća radnja:</strong> Izraditi odgovor na tužbu s prijedlogom za obustavu spora (čl. 24. st. 3. ZUS-a) uz dostavu preslike rješenja sudu
                                                    {spor.rokDatum ? (
                                                      <>
                                                        {' '}do <strong className="text-rose-700 dark:text-rose-300 underline">{spor.rokDatum}</strong>
                                                      </>
                                                    ) : (
                                                      ''
                                                    )}.
                                                  </p>
                                                </div>
                                              </div>
                                            )}

                                          {/* ŽALBENI POSTUPAK PRED VISOKIM UPRAVNIM SUDOM RH (VUSRH) */}
                                          {spor.isPredVusrh && (
                                            <div className="p-4 rounded-xl bg-gradient-to-r from-purple-50 via-indigo-50 to-purple-50 dark:from-purple-950/45 dark:via-indigo-950/35 dark:to-purple-950/45 border-2 border-purple-400 dark:border-purple-700 space-y-2 shadow-xs">
                                              <div className="flex items-center justify-between flex-wrap gap-2">
                                                <div className="flex items-center gap-2">
                                                  <span className="p-1.5 rounded-lg bg-purple-600 text-white shadow-xs">
                                                    <Scale className="w-5 h-5" />
                                                  </span>
                                                  <div>
                                                    <span className="text-xs font-black text-purple-950 dark:text-purple-100 uppercase tracking-wide">
                                                      Žalbeni postupak pred Visokim upravnim sudom RH (VUSRH)
                                                    </span>
                                                    <p className="text-2xs text-purple-800 dark:text-purple-300">
                                                      Prvostupanjska presuda nije pravomoćna — uložena je žalba i čeka se odluka VUSRH
                                                    </p>
                                                  </div>
                                                </div>
                                                <div className="flex items-center gap-2 flex-wrap">
                                                  {spor.cekaOdgovorNaZalbu && (
                                                    <span
                                                      className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${
                                                        spor.hitnost === 'danas'
                                                          ? 'bg-rose-600 text-white animate-pulse shadow-xs'
                                                          : spor.hitnost === 'isteklo'
                                                          ? 'bg-rose-100 text-rose-900 border border-rose-400 dark:bg-rose-950 dark:text-rose-200'
                                                          : 'bg-purple-600 text-white'
                                                      }`}
                                                    >
                                                      {spor.rokDatum
                                                        ? `⏳ Rok za odgovor na žalbu: ${spor.rokDatum}`
                                                        : '⏳ Čeka se odgovor na žalbu'}
                                                    </span>
                                                  )}
                                                  <button
                                                    type="button"
                                                    onClick={() => startEditingSpor(spor)}
                                                    className="flex items-center gap-1 text-xs px-3 py-1 rounded-lg font-bold bg-white dark:bg-slate-900 text-purple-700 dark:text-purple-300 border border-purple-300 dark:border-purple-700 hover:bg-purple-50 shadow-2xs transition-colors cursor-pointer"
                                                  >
                                                    <Pencil className="w-3.5 h-3.5" />
                                                    <span>Evidentiraj odgovor / odluku VUSRH</span>
                                                  </button>
                                                </div>
                                              </div>
                                              <div className="text-xs text-slate-800 dark:text-slate-200 bg-white/75 dark:bg-slate-900/60 p-2.5 rounded-lg border border-purple-200/80 dark:border-purple-900/50 flex flex-wrap gap-x-6 gap-y-1">
                                                <p>
                                                  <span className="text-slate-500">I. st. presuda:</span>{' '}
                                                  <strong>{spor.presudaTroskovi || '-'}</strong>
                                                  {spor.datumZapPresude ? ` (${spor.datumZapPresude})` : ''}
                                                </p>
                                                <p>
                                                  <span className="text-slate-500">Žalba:</span>{' '}
                                                  <strong className="text-purple-900 dark:text-purple-200">
                                                    {spor.zalbaPresuda && spor.zalbaPresuda.toLowerCase() !== 'da'
                                                      ? spor.zalbaPresuda
                                                      : 'Izjavljena žalba na presudu'}
                                                  </strong>
                                                </p>
                                                <p>
                                                  <span className="text-slate-500">VUSRH status:</span>{' '}
                                                  <strong>{spor.visokiUpravniSud || 'U tijeku pred VUSRH (čeka se odluka)'}</strong>
                                                </p>
                                              </div>
                                            </div>
                                          )}

                                          {/* HITNO UPOZORENJE ZA PREDMETE GDJE MINISTARSTVO MORA DONIJETI RJEŠENJE PO PRESUDI */}
                                          {spor.cekaAktPoPresudi && (
                                            <div className="p-4 rounded-xl bg-gradient-to-r from-rose-50 via-amber-50 to-rose-50 dark:from-rose-950/40 dark:via-amber-950/30 dark:to-rose-950/40 border-2 border-rose-400 dark:border-rose-700 space-y-2 shadow-xs">
                                              <div className="flex items-center justify-between flex-wrap gap-2">
                                                <div className="flex items-center gap-2">
                                                  <span className="p-1.5 rounded-lg bg-rose-600 text-white shadow-xs">
                                                    <AlertTriangle className="w-5 h-5 animate-pulse" />
                                                  </span>
                                                  <div>
                                                    <span className="text-xs font-black text-rose-950 dark:text-rose-100 uppercase tracking-wide">
                                                      Obveza donošenja drugostupanjskog rješenja po presudi suda
                                                    </span>
                                                    <p className="text-2xs text-rose-800 dark:text-rose-300">
                                                      {spor.sud} — Poslovni broj: <strong>{spor.poslovniBroj}</strong>
                                                    </p>
                                                  </div>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                  <span className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${
                                                    spor.hitnost === 'danas'
                                                      ? 'bg-rose-600 text-white animate-pulse shadow-xs'
                                                      : spor.hitnost === 'isteklo'
                                                      ? 'bg-rose-100 text-rose-900 border border-rose-400 dark:bg-rose-950 dark:text-rose-200'
                                                      : 'bg-amber-500 text-white'
                                                  }`}>
                                                    {spor.hitnost === 'danas'
                                                      ? '⚠️ ROK ISTJEČE DANAS!'
                                                      : spor.hitnost === 'isteklo'
                                                      ? `⚠️ ROK ISTEKAO PRIJE ${Math.abs(spor.danaDoRoka!)} DANA`
                                                      : `⏳ PREOSTALO JOŠ ${spor.danaDoRoka} DANA`}
                                                  </span>
                                                  <button
                                                    type="button"
                                                    onClick={() => startEditingSpor(spor)}
                                                    className="flex items-center gap-1 text-xs px-3 py-1 rounded-lg font-bold bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700 hover:bg-indigo-50 shadow-2xs transition-colors cursor-pointer"
                                                  >
                                                    <Pencil className="w-3.5 h-3.5" />
                                                    <span>Evidentiraj doneseno rješenje</span>
                                                  </button>
                                                </div>
                                              </div>
                                              <div className="text-xs text-slate-800 dark:text-slate-200 bg-white/70 dark:bg-slate-900/60 p-2.5 rounded-lg border border-rose-200/80 dark:border-rose-900/40">
                                                <p>
                                                  Sud je presudom naložio: <strong className="text-slate-950 dark:text-white">&ldquo;{spor.presudaTroskovi}&rdquo;</strong> (presuda zaprimljena <strong>{spor.datumZapPresude || '-'}</strong>).
                                                </p>
                                                <p className="mt-1">
                                                  Krajnji rok za donošenje i otpremu drugostupanjskog rješenja: <strong className="text-rose-700 dark:text-rose-300 underline text-sm">{spor.rokDatum || 'Hitno'}</strong> {spor.danaDoRoka === 0 ? '(danas je zadnji dan roka!)' : ''}.
                                                </p>
                                              </div>
                                            </div>
                                          )}

                                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                                            {/* Kartica 1: Tužba i odgovor */}
                                            <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 shadow-2xs space-y-2">
                                              <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                                                <Clock className="w-3.5 h-3.5 text-indigo-500" />
                                                Tužba & Odgovor sudu
                                              </p>
                                              <div className="space-y-1 text-slate-700 dark:text-slate-300">
                                                <p><span className="text-slate-400">Preuzeto s e-Kom:</span> <strong>{spor.tuzbaPreuzeta || '-'}</strong></p>
                                                {!spor.isPresudeno ? (
                                                  <p><span className="text-slate-400">Rok suda:</span> <strong className={spor.rokDatum ? 'text-rose-600 dark:text-rose-400' : ''}>{spor.rokDatum || 'Nema određenog roka'}</strong></p>
                                                ) : (
                                                  <p><span className="text-slate-400">Faza tužbe:</span> <span className="font-semibold text-emerald-700 dark:text-emerald-400">Dovršeno presudom suda</span></p>
                                                )}
                                                <p><span className="text-slate-400">Odgovor na tužbu:</span> <strong>{spor.odgovorNaTuzbu || 'Nije poslano'}</strong></p>
                                                {!spor.isPresudeno && !spor.isOdgovoreno && (
                                                  <div className="pt-2">
                                                    <button
                                                      type="button"
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        setOdgovorModalSpor(spor);
                                                      }}
                                                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/80 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors cursor-pointer"
                                                    >
                                                      <FileText className="w-3.5 h-3.5" />
                                                      <span>📄 Sastavi odgovor na tužbu (.docx)</span>
                                                    </button>
                                                  </div>
                                                )}
                                              {spor.isSutnjaUprave && (
                                                spor.povezanoRjesenje?.doneseno && !spor.isOdgovoreno ? (
                                                  <div className="mt-2 p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-2xs">
                                                    <strong>Šutnja uprave — II. rješenje doneseno ({spor.povezanoRjesenje.klasa}):</strong> Izraditi odgovor na tužbu s prijedlogom obustave spora (čl. 24. st. 3. ZUS).
                                                  </div>
                                                ) : (
                                                  <div className="mt-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-2xs">
                                                    <strong>Šutnja uprave (čl. 24. ZUS):</strong> Provjeriti je li spis dostavljen sudu i pripremiti drugostupanjski akt.
                                                  </div>
                                                )
                                              )}
                                            </div>
                                          </div>

                                          {/* Kartica 2: Dosuđeni troškovi i paricijski rok */}
                                          <div className={`p-3.5 rounded-xl border shadow-2xs space-y-2 ${
                                            spor.troskoviInfo?.status === 'neplaceno'
                                              ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                                              : spor.troskoviInfo?.status === 'poslan_nalog' || spor.troskoviInfo?.bojaOznake === 'smedje' || spor.troskoviInfo?.status === 'placeno'
                                              ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-300/80 dark:border-emerald-800/80'
                                              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-700/80'
                                          }`}>
                                            <p className="text-2xs font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                                              <span>💰</span> Dosuđeni troškovi & Rok
                                            </p>
                                            {spor.troskoviInfo && spor.troskoviInfo.imaTroskova ? (
                                              <div className="space-y-1.5 text-slate-700 dark:text-slate-300">
                                                {spor.troskoviInfo.iznos && (
                                                  <div className="flex items-center justify-between">
                                                    <span className="text-slate-500">Iznos:</span>
                                                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">{spor.troskoviInfo.iznos}</span>
                                                  </div>
                                                )}
                                                <div className="flex items-center justify-between">
                                                  <span className="text-slate-500">Status:</span>
                                                  {spor.troskoviInfo.status === 'poslan_nalog' ||
                                                  spor.troskoviInfo.status === 'placeno' ||
                                                  spor.troskoviInfo.bojaOznake === 'smedje' ? (
                                                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                                      🟢 Nalog poslan {spor.troskoviInfo.nalogDatum ? `${spor.troskoviInfo.nalogDatum} ` : ''}- plaćeno
                                                    </span>
                                                  ) : (
                                                    <span className="font-bold text-rose-600 dark:text-rose-400 animate-pulse">
                                                      🟡 Čeka nalog (žuto u tablici)
                                                    </span>
                                                  )}
                                                </div>

                                                <div className="flex items-center justify-between text-2xs">
                                                  <span className="text-slate-500">Evidencija u Excelu:</span>
                                                  <span className="font-mono text-slate-700 dark:text-slate-300">
                                                    {spor.troskoviInfo.bojaOznake === 'zuto'
                                                      ? '🟡 Žuto obojano (neplaćeno)'
                                                      : spor.troskoviInfo.bojaOznake === 'smedje'
                                                      ? '🟢 Smeđe obojano (nalog poslan - plaćeno)'
                                                      : spor.troskoviInfo.status === 'placeno'
                                                      ? '🟢 Plaćeno'
                                                      : 'Tekstualni zapis'}
                                                  </span>
                                                </div>

                                                {spor.troskoviInfo.rokPlacanja && (
                                                  <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-2xs space-y-1">
                                                    <div className="flex items-center justify-between font-semibold">
                                                      <span className="text-slate-600 dark:text-slate-400">Rok dospijeća:</span>
                                                      <span className="text-rose-600 dark:text-rose-400">{spor.troskoviInfo.rokPlacanja}</span>
                                                    </div>
                                                    {spor.troskoviInfo.danaDoRoka !== null && spor.troskoviInfo.danaDoRoka !== undefined && (
                                                      <p className="text-slate-500">
                                                        {spor.troskoviInfo.danaDoRoka < 0
                                                          ? `Rok je istekao prije ${Math.abs(spor.troskoviInfo.danaDoRoka)} dana!`
                                                          : spor.troskoviInfo.danaDoRoka === 0
                                                          ? 'Danas istječe rok za isplatu!'
                                                          : `Preostalo još ${spor.troskoviInfo.danaDoRoka} dana za isplatu`}
                                                      </p>
                                                    )}
                                                  </div>
                                                )}

                                                <div className="p-2 rounded bg-slate-100 dark:bg-slate-800 text-2xs text-slate-600 dark:text-slate-400">
                                                  <p className="font-medium text-slate-700 dark:text-slate-300">Pravilo paricijskog roka:</p>
                                                  <p className="mt-0.5">
                                                    &quot;15 dana od pravomoćnosti&quot; = 15 dana za žalbu na VUSRH + 15 dana paricijski rok (ukupno 30 dana od dana primitka presude).
                                                  </p>
                                                </div>
                                              </div>
                                            ) : (
                                              <p className="text-slate-400 italic py-2">U ovom predmetu nisu evidentirani dosuđeni troškovi protiv Ministarstva.</p>
                                            )}
                                          </div>

                                          {/* Kartica 3: Presuda i pravni lijekovi */}
                                          <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 shadow-2xs space-y-2">
                                            <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                                              <FileText className="w-3.5 h-3.5 text-blue-500" />
                                              Presuda & Obveza Ministarstva
                                            </p>
                                            <div className="space-y-1 text-slate-700 dark:text-slate-300">
                                              <p><span className="text-slate-400">Odluka suda:</span> <strong>{spor.presudaTroskovi || 'Još nema presude (u radu)'}</strong></p>
                                              <p><span className="text-slate-400">Datum zaprimanja:</span> <strong>{spor.datumZapPresude || '-'}</strong></p>
                                              <p>
                                                <span className="text-slate-400">Žalba na presudu:</span>{' '}
                                                <strong className={spor.isPredVusrh ? 'text-purple-700 dark:text-purple-300' : ''}>
                                                  {spor.zalbaPresuda || 'Nije podnesena / Pravomoćno'}
                                                </strong>
                                              </p>
                                              <p>
                                                <span className="text-slate-400">Visoki upravni sud (VUSRH):</span>{' '}
                                                {spor.isPredVusrh ? (
                                                  <strong className="text-purple-700 dark:text-purple-300">
                                                    {spor.visokiUpravniSud || 'U tijeku pred VUSRH (čeka se odluka)'}
                                                  </strong>
                                                ) : (
                                                  <strong>{spor.visokiUpravniSud || '-'}</strong>
                                                )}
                                              </p>
                                              {spor.cekaAktPoPresudi && (
                                                <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 my-1 text-2xs space-y-0.5">
                                                  <p className="text-slate-500 dark:text-slate-400 font-semibold">Rok za drugostupanjsko rješenje:</p>
                                                  <p className="text-xs font-black text-rose-700 dark:text-rose-300">
                                                    {spor.rokDatum || 'Hitno'}{' '}
                                                    <span>
                                                      {spor.danaDoRoka === 0
                                                        ? '(DANAS ISTJEČE ROK!)'
                                                        : spor.danaDoRoka !== null && spor.danaDoRoka !== undefined && spor.danaDoRoka < 0
                                                        ? `(ISTEKLO prije ${Math.abs(spor.danaDoRoka)} d)`
                                                        : spor.danaDoRoka !== null && spor.danaDoRoka !== undefined
                                                        ? `(još ${spor.danaDoRoka} dana)`
                                                        : ''}
                                                    </span>
                                                  </p>
                                                </div>
                                              )}
                                              <div>
                                                <span className="text-slate-400">Akt UP/II po presudi:</span>{' '}
                                                {spor.cekaAktPoPresudi ? (
                                                  <div className="mt-1 flex items-center justify-between gap-1 flex-wrap">
                                                    <span className="px-2 py-0.5 rounded text-2xs font-bold bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200 border border-amber-300">
                                                      ⏳ Čeka donošenje rješenja {spor.aktUpIiPoPresudi ? `(${spor.aktUpIiPoPresudi})` : ''}
                                                    </span>
                                                    <button
                                                      type="button"
                                                      onClick={() => startEditingSpor(spor)}
                                                      className="text-2xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                                                    >
                                                      + Unesi rješenje
                                                    </button>
                                                  </div>
                                                ) : spor.isPonistenoPrvoIDrugo ? (
                                                  <SporDualAnnulmentInfo spor={spor} variant="card" onEdit={() => startEditingSpor(spor)} />
                                                ) : spor.aktUpIiPoPresudi ? (
                                                  <strong className="text-emerald-700 dark:text-emerald-400">{spor.aktUpIiPoPresudi}</strong>
                                                ) : (
                                                  <span className="text-slate-400 italic">Nije evidentirano</span>
                                                )}
                                              </div>
                                            </div>
                                          </div>

                                          {/* Kartica 4: Predmet i napomena */}
                                          <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 shadow-2xs space-y-2">
                                            <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                                              <User className="w-3.5 h-3.5 text-purple-500" />
                                              Predmet & Rješavatelj
                                            </p>
                                            <div className="space-y-1 text-slate-700 dark:text-slate-300">
                                              <p><span className="text-slate-400">Rješavatelj:</span> <strong>{spor.rjesavatelj || '-'}</strong></p>
                                              <p><span className="text-slate-400">Vrsta predmeta:</span> <strong>{spor.predmet || '-'}</strong></p>
                                              <p>
                                                <span className="text-slate-400">
                                                  {spor.isSutnjaUprave ? 'Osnova / I. stupanj:' : 'Pobijani akt:'}
                                                </span>{' '}
                                                <strong>{spor.upIiRjesenje || (spor.isSutnjaUprave ? 'Šutnja uprave' : '-')}</strong>
                                              </p>
                                              {spor.povezanoRjesenje && (
                                                <p className="text-2xs pt-0.5">
                                                  <span className="text-slate-400">Povezani ZUP spis:</span>{' '}
                                                  <a
                                                    href={`/predmeti/${spor.povezanoRjesenje.predmetId}`}
                                                    onClick={(e) => e.stopPropagation()}
                                                    className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                                                  >
                                                    {spor.povezanoRjesenje.klasa}
                                                  </a>{' '}
                                                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                                    ({spor.povezanoRjesenje.doneseno ? 'Rješenje doneseno' : spor.povezanoRjesenje.faza || 'U radu'})
                                                  </span>
                                                </p>
                                              )}
                                              {spor.vrijednostNapomena && (
                                                <div className="mt-2 p-2 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xs leading-relaxed">
                                                  <span className="text-slate-400 font-semibold">Bilješka / Napomena:</span> {spor.vrijednostNapomena}
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SUB-TAB 2: RADAR ROKOVA */}
          {sporoviSubTab === 'radar' && (
            <div className="space-y-4">
              {/* OBAVIJEST O UKLANJANJU S GUMBOM ZA PONIŠTENJE */}
              {dismissNotification && (
                <div className="p-3 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-semibold flex items-center justify-between shadow-lg animate-in fade-in slide-in-from-top-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
                    <span>{dismissNotification.text}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        handleDismissSpor(dismissNotification.spor, !dismissNotification.isUndo);
                        setDismissNotification(null);
                      }}
                      className="px-2.5 py-1 rounded text-2xs font-bold uppercase tracking-wider bg-white/20 hover:bg-white/30 dark:bg-black/10 dark:hover:bg-black/20 text-white dark:text-slate-900 transition-colors cursor-pointer"
                    >
                      {dismissNotification.isUndo ? 'Ponovno ukloni' : '↩️ Poništi (vrati)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissNotification(null)}
                      className="text-slate-400 hover:text-white dark:hover:text-black p-0.5 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}

              <div className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-rose-600 mt-0.5 shrink-0" />
                  <div className="text-xs text-rose-900 dark:text-rose-200">
                    <p className="font-bold text-sm">Radar zakonskih i sudskih rokova (ZUS)</p>
                    <p className="mt-0.5">
                      Ovdje su automatski izdvojeni svi sporovi koji čekaju poduzimanje radnje (odgovor na tužbu, dostavu spisa ili izradu drugostupanjskog rješenja nakon presude kod šutnje uprave).
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setSporoviSubTab('tablica');
                    setStatusFilter('sve');
                  }}
                  className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 transition-colors shadow-2xs cursor-pointer"
                >
                  <span>← Natrag na popis sporova</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {radarSporovi.length === 0 ? (
                  <div className="col-span-2 py-12 text-center text-slate-400">
                    Nema hitnih rokova u ovom trenutku! Svi odgovori su evidentirani.
                  </div>
                ) : (
                  radarSporovi.map((spor) => (
                    <div
                      key={spor.id}
                      className={`p-4 rounded-2xl border bg-white dark:bg-slate-900 shadow-2xs space-y-2 hover:border-indigo-300 transition-colors ${
                        spor.cekaOdgovorNaZalbu
                          ? 'border-2 border-purple-400 dark:border-purple-700 bg-purple-50/20 dark:bg-purple-950/20'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                              {spor.poslovniBroj}
                            </span>
                            <span className="text-2xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                              {spor.sud}
                            </span>
                          </div>
                          <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-0.5">
                            {spor.tuzitelj}
                          </p>
                        </div>

                        {spor.hitnost === 'isteklo' && (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                            Isteklo prije {Math.abs(spor.danaDoRoka!)} d
                          </span>
                        )}
                        {spor.hitnost === 'danas' && (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-rose-600 text-white animate-pulse">
                            Danas!
                          </span>
                        )}
                        {spor.hitnost === 'kriticno' && (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                            Još {spor.danaDoRoka} dana!
                          </span>
                        )}
                        {spor.hitnost === 'hitno' && (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                            Još {spor.danaDoRoka} dana
                          </span>
                        )}
                        {spor.hitnost === 'u_roku' && (
                          <span className="px-2 py-0.5 rounded-full text-2xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                            Još {spor.danaDoRoka} dana
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-xl">
                        {spor.cekaAktPoPresudi ? (
                          <>
                            <p className="text-rose-900 dark:text-rose-200 font-bold flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                              <span>Obveza: Donošenje drugostupanjskog rješenja</span>
                            </p>
                            <p><strong>Nalog presude:</strong> {spor.presudaTroskovi}</p>
                            <p>
                              <strong>Rok za rješenje:</strong>{' '}
                              <span className="font-extrabold text-rose-600 dark:text-rose-400">
                                {spor.rokDatum || 'Hitno'}
                              </span>
                              {spor.datumZapPresude && ` (zaprimljeno: ${spor.datumZapPresude})`}
                            </p>
                          </>
                        ) : spor.cekaOdgovorNaZalbu ? (
                          <>
                            <p className="text-purple-900 dark:text-purple-200 font-bold flex items-center gap-1.5">
                              <Scale className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                              <span>Obveza: Odgovor na žalbu (Visoki upravni sud RH)</span>
                            </p>
                            <p><strong>Žalba:</strong> {spor.zalbaPresuda}</p>
                            <p>
                              <strong>Rok za odgovor na žalbu:</strong>{' '}
                              <span className="font-extrabold text-purple-700 dark:text-purple-300">
                                {spor.rokDatum || 'Hitno'}
                              </span>
                            </p>
                          </>
                        ) : (
                          <p><strong>Evidencija:</strong> {spor.odgovorNaTuzbu || spor.aktUpIiPoPresudi || '-'}</p>
                        )}
                        <p><strong>Rješavatelj:</strong> {spor.rjesavatelj || '-'}</p>
                        {spor.upIiRjesenje && <p><strong>Spis:</strong> {spor.upIiRjesenje}</p>}
                        {spor.isSutnjaUprave &&
                          spor.povezanoRjesenje?.doneseno &&
                          !spor.isPresudeno &&
                          !spor.isOdgovoreno && (
                            <p className="mt-1 px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 font-semibold">
                              ✓ Doneseno II. rješenje ({spor.povezanoRjesenje.klasa}) — izraditi odgovor na tužbu!
                            </p>
                          )}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              setSporoviSubTab('tablica');
                              setSelectedSpor(spor);
                            }}
                            className="text-2xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            Prikaži u tablici →
                          </button>
                          {spor.cekaAktPoPresudi || spor.cekaOdgovorNaZalbu ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSporoviSubTab('tablica');
                                setSelectedSpor(spor);
                                startEditingSpor(spor);
                              }}
                              className={`flex items-center gap-1 text-2xs px-2 py-0.5 rounded font-semibold border transition-colors cursor-pointer ${
                                spor.cekaOdgovorNaZalbu
                                  ? 'bg-purple-50 dark:bg-purple-950 text-purple-800 dark:text-purple-200 border-purple-300 dark:border-purple-700 hover:bg-purple-100'
                                  : 'bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700 hover:bg-amber-100'
                              }`}
                            >
                              <Pencil className="w-3 h-3" />
                              <span>
                                {spor.cekaOdgovorNaZalbu
                                  ? '✏️ Evidentiraj odgovor na žalbu'
                                  : '✏️ Unesi doneseno rješenje'}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOdgovorModalSpor(spor);
                              }}
                              className="flex items-center gap-1 text-2xs px-2 py-0.5 rounded font-semibold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition-colors cursor-pointer"
                            >
                              <FileText className="w-3 h-3" />
                              <span>📄 Odgovor (.docx)</span>
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleDismissSpor(spor, false);
                          }}
                          disabled={dismissingId === spor.id}
                          className="text-2xs font-semibold text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 flex items-center gap-1 transition-colors cursor-pointer px-2 py-0.5 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Ukloni ovaj predmet s radara i iz aktivnih sporova"
                        >
                          <Trash2 className="w-3 h-3 text-rose-600" />
                          <span>Ukloni s radara</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* UVOZ IZ E-KOMUNIKACIJE & RUČNI UNOS */}
          {sporoviSubTab === 'uvoz' && (
            <EKomunikacijaImportPanel
              sporovi={sporovi}
              onSporSaved={handleImportedSporSaved}
              onBack={() => setSporoviSubTab('tablica')}
              onOpenOdgovorModal={(tempSpor) => setOdgovorModalSpor(tempSpor)}
              onOpenSporInTable={(spor, filter) => {
                setStatusFilter(filter);
                setRjesavateljFilter('sve');
                setSearchQuery('');
                setSelectedSpor(spor);
                setSporoviSubTab('tablica');
              }}
              onFilterByRjesavatelj={(rj) => {
                setStatusFilter('sve');
                setRjesavateljFilter(rj);
                setSearchQuery('');
                setSporoviSubTab('tablica');
              }}
            />
          )}
        </div>
      )}

      {/* MODAL ZA SASTAVLJANJE ODGOVORA NA TUŽBU (.DOCX) */}
      <OdgovorNaTuzbuModal
        isOpen={!!odgovorModalSpor}
        onClose={() => setOdgovorModalSpor(null)}
        spor={odgovorModalSpor}
      />

      {/* VIEW 2: DRUGOSTUPANJSKI UPRAVNI PREDMETI (ZUP) */}
      {mainView === 'zup' && (
        <div className="space-y-6 animate-in fade-in-50 duration-200">
          <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shadow-2xs">
                <Inbox className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                  Drugostupanjski upravni predmeti (ZUP)
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                  Žalbeni predmeti u radu, praćenje zakonskog roka (60 dana - čl. 121. ZUP) i slanje izravnih žalbi na nadležni postupak
                </p>
              </div>
            </div>

            <NewPredmetButton
              defaultNadlezniStatus={zupSubTab === 'nadlezni' ? 'potrebno_poslati' : ''}
            />
          </header>

          {/* Kartice unutar drugostupanjskih predmeta */}
          <div className="flex flex-wrap items-center gap-2 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 w-fit">
            <button
              type="button"
              onClick={() => setZupSubTab('u_radu')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm transition-all cursor-pointer ${
                zupSubTab === 'u_radu'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-semibold'
              }`}
            >
              <Inbox className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>U radu (rješavanje)</span>
              <span className="px-2 py-0.5 rounded-full text-xs bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-semibold">
                {uRaduPredmeti.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setZupSubTab('nadlezni')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm transition-all cursor-pointer ${
                zupSubTab === 'nadlezni'
                  ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-semibold'
              }`}
            >
              <Send className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Na nadležnom postupku</span>
              <span className="px-2 py-0.5 rounded-full text-xs bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 font-semibold">
                {nadlezniAktivni.length}
              </span>
              {zaPoslatiCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 animate-pulse">
                  {zaPoslatiCount} za poslati
                </span>
              )}
            </button>
          </div>

          {zupSubTab === 'u_radu' ? (
            <PredmetiTable initialPredmeti={uRaduPredmeti} type="aktivni" />
          ) : (
            <NadlezniPostupakView predmeti={initialPredmeti} />
          )}
        </div>
      )}
    </div>
  );
}
