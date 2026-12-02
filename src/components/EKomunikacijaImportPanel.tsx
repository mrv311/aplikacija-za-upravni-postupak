'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  FolderOpen,
  Gavel,
  Link as LinkIcon,
  Loader2,
  RefreshCw,
  Scale,
  Search,
  Sparkles,
  Upload,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import type { UpravniSpor } from '@/lib/upravni-sporovi';
import type { ExtractedCourtCase } from '@/lib/court-packet-parser';
import {
  computeOfficialSporStats,
  type OfficialSporStats,
} from '@/lib/spor-matcher';
import {
  analyzeCourtPacketAction,
  analyzeFromOneDriveFolderAction,
  applyImportedPacketToSporAction,
  listOneDriveFoldersAction,
  saveNewSporAction,
  type OneDriveFolderItem,
} from '@/app/actions/sporoviActions';

interface EKomunikacijaImportPanelProps {
  sporovi: UpravniSpor[];
  onSporSaved: (result: {
    spor: UpravniSpor;
    mode: 'updated' | 'created';
    movedToResolved?: boolean;
  }) => void | Promise<void>;
  onOpenSporInTable?: (
    spor: UpravniSpor,
    filterStatus: 'u_radu' | 'vus_u_tijeku' | 'rijeseno' | 'sve'
  ) => void;
  onFilterByRjesavatelj?: (rjesavatelj: string) => void;
  onOpenOdgovorModal?: (spor: UpravniSpor) => void;
  onBack?: () => void;
  showHeader?: boolean;
}

interface SaveSummary {
  spor: UpravniSpor;
  mode: 'updated' | 'created';
  movedToResolved: boolean;
  movedToVusrh?: boolean;
  previousStatus?: 'u_radu' | 'pred_vusrh' | 'rijeseno';
  newStatus: 'u_radu' | 'pred_vusrh' | 'rijeseno';
  rjesavateljStats?: OfficialSporStats | null;
  zupPredmetUpdated?: boolean;
}

export default function EKomunikacijaImportPanel({
  sporovi,
  onSporSaved,
  onOpenSporInTable,
  onFilterByRjesavatelj,
  onOpenOdgovorModal,
  onBack,
  showHeader = true,
}: EKomunikacijaImportPanelProps) {
  // Upload / OneDrive states
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState('');
  const [extractedData, setExtractedData] = useState<ExtractedCourtCase | null>(null);
  const [saveSummary, setSaveSummary] = useState<SaveSummary | null>(null);
  const [saveErrorMsg, setSaveErrorMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // OneDrive folders
  const [oneDriveFolders, setOneDriveFolders] = useState<OneDriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [folderSearch, setFolderSearch] = useState('');

  // Mode: update existing vs create new
  const [importMode, setImportMode] = useState<'update_existing' | 'create_new'>('create_new');
  const [selectedTargetSpor, setSelectedTargetSpor] = useState<UpravniSpor | null>(null);
  const [showTargetPicker, setShowTargetPicker] = useState(false);
  const [targetSearch, setTargetSearch] = useState('');

  // Editable form states
  const [formSud, setFormSud] = useState('');
  const [formPoslovniBroj, setFormPoslovniBroj] = useState('');
  const [formTuzitelj, setFormTuzitelj] = useState('');
  const [formOib, setFormOib] = useState('');
  const [formVrstaSpora, setFormVrstaSpora] = useState('Pobijanje rješenja');
  const [formPredmet, setFormPredmet] = useState('nuv');
  const [formPobijaniAkt, setFormPobijaniAkt] = useState('');
  const [formDatumPreuzimanja, setFormDatumPreuzimanja] = useState('');
  const [formRokDana, setFormRokDana] = useState(30);
  const [formRokDospijeca, setFormRokDospijeca] = useState('');
  const [formRjesavatelj, setFormRjesavatelj] = useState('');
  const [formSazetak, setFormSazetak] = useState('');
  const [formBiljeska, setFormBiljeska] = useState('');
  const [formPresuda, setFormPresuda] = useState('');
  const [formDatumZapPresude, setFormDatumZapPresude] = useState('');
  const [formAktPoPresudi, setFormAktPoPresudi] = useState('');
  const [formZalba, setFormZalba] = useState('');
  const [formVus, setFormVus] = useState('');
  const [formTroskoviNapomena, setFormTroskoviNapomena] = useState('');

  const rjesavateljiOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of sporovi) {
      const r = (s.rjesavatelj || '').trim();
      if (r && !r.toLowerCase().includes('nije zaprimljen')) {
        set.add(r);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'hr'));
  }, [sporovi]);

  const loadOneDriveFolders = async () => {
    setLoadingFolders(true);
    try {
      const res = await listOneDriveFoldersAction();
      if (res.success) {
        setOneDriveFolders(res.folders);
      }
    } catch (err) {
      console.error('Greška pri listanju mapa OneDrive-a:', err);
    } finally {
      setLoadingFolders(false);
    }
  };

  useEffect(() => {
    loadOneDriveFolders();
  }, []);

  const filteredOneDriveFolders = useMemo(() => {
    const q = folderSearch.toLowerCase().trim();
    if (!q) return oneDriveFolders;
    return oneDriveFolders.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.subfolders.some((sf) => sf.name.toLowerCase().includes(q))
    );
  }, [oneDriveFolders, folderSearch]);

  const filteredTargetSporovi = useMemo(() => {
    const q = targetSearch.toLowerCase().trim();
    const activeFirst = [...sporovi].filter((s) => !s.isDismissed);
    if (!q) {
      if (extractedData?.tipPaketa === 'zalba_vus') {
        return activeFirst.filter((s) => s.isPresudeno || s.isPredVusrh).slice(0, 15);
      }
      return activeFirst.filter((s) => !s.isPresudeno || s.cekaAktPoPresudi).slice(0, 12);
    }
    return activeFirst
      .filter(
        (s) =>
          (s.poslovniBroj || '').toLowerCase().includes(q) ||
          (s.tuzitelj || '').toLowerCase().includes(q) ||
          (s.oib || '').includes(q) ||
          (s.upIiRjesenje || '').toLowerCase().includes(q) ||
          (s.rjesavatelj || '').toLowerCase().includes(q)
      )
      .slice(0, 15);
  }, [sporovi, targetSearch, extractedData?.tipPaketa]);

  const applyTargetSporContext = (target: UpravniSpor, data: ExtractedCourtCase | null) => {
    setSelectedTargetSpor(target);
    setImportMode('update_existing');
    setFormSud(target.sud || data?.sud || '');
    setFormPoslovniBroj(target.poslovniBroj || data?.poslovniBroj || '');
    setFormTuzitelj(target.tuzitelj || data?.tuzitelj || '');
    setFormOib(target.oib || data?.oib || '');
    setFormVrstaSpora(target.isSutnjaUprave ? 'Šutnja uprave' : 'Pobijanje rješenja');
    setFormPredmet(target.predmet || data?.predmet || '');
    setFormPobijaniAkt(target.upIiRjesenje || data?.pobijaniAkt || '');
    setFormRjesavatelj(target.rjesavatelj || data?.rjesavateljPreporuka || '');

    // Ako je VUSRH presuda, čuvaj postojeću I. st. presudu i popuni VUSRH stupac
    if (data?.presudaPodaci?.jeVusrh) {
      setFormPresuda(target.presudaTroskovi || data.presudaPodaci.presudaTekst);
      setFormDatumZapPresude(target.datumZapPresude || data.presudaPodaci.datumZapPresude);
      setFormVus(data.presudaPodaci.visokiUpravniSudTekst || data.presudaPodaci.presudaTekst);
      setFormZalba(target.zalbaPresuda || '');
    } else if (data?.presudaPodaci) {
      setFormPresuda(data.presudaPodaci.presudaTekst);
      setFormDatumZapPresude(data.presudaPodaci.datumZapPresude);
      setFormAktPoPresudi(
        data.presudaPodaci.aktUpIiPoPresudiPredlog || target.aktUpIiPoPresudi || ''
      );
      setFormVus(target.visokiUpravniSud || '');
      setFormZalba(target.zalbaPresuda || '');
    } else if (data?.tipPaketa === 'zalba_vus') {
      setFormPresuda(target.presudaTroskovi || '');
      setFormDatumZapPresude(target.datumZapPresude || '');
      setFormAktPoPresudi(target.aktUpIiPoPresudi || '');
      setFormZalba(
        data.zalbaPodaci?.zalbaPresudaTekst ||
          `Žalba zaprimljena ${data.datumPreuzimanjaFormat}`
      );
      setFormVus(
        data.zalbaPodaci?.visokiUpravniSudTekst ||
          target.visokiUpravniSud ||
          `U tijeku pred VUSRH (žalba od ${data.datumPreuzimanjaFormat})`
      );
    } else {
      setFormPresuda(target.presudaTroskovi || '');
      setFormDatumZapPresude(target.datumZapPresude || '');
      setFormAktPoPresudi(target.aktUpIiPoPresudi || '');
      setFormVus(target.visokiUpravniSud || '');
      setFormZalba(target.zalbaPresuda || '');
    }
    setShowTargetPicker(false);
  };

  const populateFormWithExtracted = (data: ExtractedCourtCase) => {
    setExtractedData(data);
    setSaveSummary(null);
    setSaveErrorMsg('');

    const matched = data.matchedSpor || null;
    setSelectedTargetSpor(matched);
    setImportMode(matched ? 'update_existing' : 'create_new');

    setFormSud(matched?.sud || data.sud);
    setFormPoslovniBroj(matched?.poslovniBroj || data.poslovniBroj);
    setFormTuzitelj(matched?.tuzitelj || data.tuzitelj);
    setFormOib(matched?.oib || data.oib || '');
    setFormVrstaSpora(
      matched
        ? matched.isSutnjaUprave
          ? 'Šutnja uprave'
          : 'Pobijanje rješenja'
        : data.vrstaSpora
    );
    setFormPredmet(matched?.predmet || data.predmet);
    setFormPobijaniAkt(matched?.upIiRjesenje || data.pobijaniAkt || '');
    setFormDatumPreuzimanja(data.datumPreuzimanja);
    setFormRokDana(data.rokDana);
    setFormRokDospijeca(data.rokDospijecaFormat);
    setFormRjesavatelj(
      matched?.rjesavatelj || data.rjesavateljPreporuka || ''
    );
    setFormSazetak(data.sazetak);
    setFormBiljeska(data.autoBiljeska || '');

    if (data.presudaPodaci) {
      if (data.presudaPodaci.jeVusrh && matched) {
        setFormPresuda(matched.presudaTroskovi || data.presudaPodaci.presudaTekst);
        setFormDatumZapPresude(matched.datumZapPresude || data.presudaPodaci.datumZapPresude);
        setFormVus(
          data.presudaPodaci.visokiUpravniSudTekst || data.presudaPodaci.presudaTekst
        );
        setFormAktPoPresudi(matched.aktUpIiPoPresudi || '');
      } else {
        setFormPresuda(data.presudaPodaci.presudaTekst);
        setFormDatumZapPresude(data.presudaPodaci.datumZapPresude);
        setFormAktPoPresudi(
          data.presudaPodaci.aktUpIiPoPresudiPredlog || matched?.aktUpIiPoPresudi || ''
        );
        setFormVus(data.presudaPodaci.visokiUpravniSudTekst || matched?.visokiUpravniSud || '');
      }
      setFormZalba(data.presudaPodaci.zalbaPresudaTekst || matched?.zalbaPresuda || '');
      setFormTroskoviNapomena(
        data.presudaPodaci.imaTroskova ? data.presudaPodaci.troskoviNapomena : ''
      );
    } else if (data.tipPaketa === 'zalba_vus') {
      setFormPresuda(matched?.presudaTroskovi || '');
      setFormDatumZapPresude(matched?.datumZapPresude || '');
      setFormAktPoPresudi(matched?.aktUpIiPoPresudi || '');
      setFormZalba(
        data.zalbaPodaci?.zalbaPresudaTekst ||
          `Žalba zaprimljena ${data.datumPreuzimanjaFormat}`
      );
      setFormVus(
        data.zalbaPodaci?.visokiUpravniSudTekst ||
          matched?.visokiUpravniSud ||
          `U tijeku pred VUSRH (žalba od ${data.datumPreuzimanjaFormat})`
      );
      setFormTroskoviNapomena('');
    } else {
      setFormPresuda(matched?.presudaTroskovi || '');
      setFormDatumZapPresude(matched?.datumZapPresude || '');
      setFormAktPoPresudi(matched?.aktUpIiPoPresudi || '');
      setFormZalba(matched?.zalbaPresuda || '');
      setFormVus(matched?.visokiUpravniSud || '');
      setFormTroskoviNapomena('');
    }
  };

  const handleAnalyzeFiles = async () => {
    if (queuedFiles.length === 0) return;
    setIsAnalyzing(true);
    setSaveErrorMsg('');
    setAnalysisStep('Čitanje PDF dokumenata i prepoznavanje vrste akta (tužba / presuda)...');

    try {
      const fd = new FormData();
      queuedFiles.forEach((f) => fd.append('files', f));

      setAnalysisStep('AI analiza, uparivanje s postojećim sporom i rješavateljem...');
      const res = await analyzeCourtPacketAction(fd);

      if (res.success && res.data) {
        populateFormWithExtracted(res.data);
      } else {
        setSaveErrorMsg(res.error || 'Nije uspjela analiza paketa.');
      }
    } catch (err: unknown) {
      setSaveErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsAnalyzing(false);
      setAnalysisStep('');
    }
  };

  const handleAnalyzeFromFolder = async (relativePath: string) => {
    setIsAnalyzing(true);
    setSaveErrorMsg('');
    setAnalysisStep(`Učitavanje i AI analiza mape: ${relativePath}...`);

    try {
      const res = await analyzeFromOneDriveFolderAction(relativePath);
      if (res.success && res.data) {
        populateFormWithExtracted(res.data);
      } else {
        setSaveErrorMsg(res.error || 'Nije uspjela analiza mape.');
      }
    } catch (err: unknown) {
      setSaveErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsAnalyzing(false);
      setAnalysisStep('');
    }
  };

  const handleConfirmSave = async () => {
    if (!formPoslovniBroj || !formTuzitelj) {
      setSaveErrorMsg('Poslovni broj i tužitelj su obavezna polja.');
      return;
    }

    setIsSaving(true);
    setSaveErrorMsg('');

    try {
      const isSutnjaSelected = formVrstaSpora === 'Šutnja uprave';

      // Ako ažuriramo postojeći spor (presuda, rješenje, žalba, podnesak)
      if (importMode === 'update_existing' && selectedTargetSpor) {
        const noteParts: string[] = [];
        if (formBiljeska.trim()) noteParts.push(formBiljeska.trim());
        if (
          formTroskoviNapomena.trim() &&
          !formBiljeska.toLowerCase().includes(formTroskoviNapomena.trim().toLowerCase())
        ) {
          noteParts.push(formTroskoviNapomena.trim());
        }
        const novaBiljeska = noteParts.join(' | ');

        const res = await applyImportedPacketToSporAction({
          targetSporId: selectedTargetSpor.id,
          targetPoslovniBroj: selectedTargetSpor.poslovniBroj || formPoslovniBroj,
          tipPaketa: extractedData?.tipPaketa || 'presuda',
          presudaTroskovi: formPresuda,
          datumZapPresude: formDatumZapPresude,
          aktUpIiPoPresudi: formAktPoPresudi,
          zalbaPresuda: formZalba,
          visokiUpravniSud: formVus,
          rjesavatelj: formRjesavatelj,
          oib: formOib,
          upIiRjesenje: formPobijaniAkt,
          predmet: formPredmet,
          isSutnjaUprave: isSutnjaSelected,
          novaBiljeska,
          povezaniZupPredmetId:
            extractedData?.povezaniPredmet?.id ||
            selectedTargetSpor.povezanoRjesenje?.predmetId,
          datumPresude: extractedData?.presudaPodaci?.datumPresude,
        });

        if (res.success && res.updatedSpor) {
          setSaveSummary({
            spor: res.updatedSpor,
            mode: 'updated',
            movedToResolved: Boolean(res.movedToResolved),
            movedToVusrh: Boolean(res.movedToVusrh),
            previousStatus: res.previousStatus,
            newStatus: res.newStatus || 'rijeseno',
            rjesavateljStats: res.rjesavateljStats,
            zupPredmetUpdated: res.zupPredmetUpdated,
          });
          await onSporSaved({
            spor: res.updatedSpor,
            mode: 'updated',
            movedToResolved: Boolean(res.movedToResolved),
          });
        } else {
          setSaveErrorMsg(res.error || 'Greška pri ažuriranju postojećeg spora.');
        }
        return;
      }

      // Inače kreiraj novi spor (nova tužba)
      const dParts = formDatumPreuzimanja.split('-');
      const formattedPreuzeto =
        dParts.length === 3
          ? `${parseInt(dParts[2], 10)}.${parseInt(dParts[1], 10)}.${dParts[0]}.`
          : formDatumPreuzimanja;

      const odgovorEvidencija =
        extractedData?.tipPaketa === 'presuda'
          ? ''
          : `rok ${formRokDana} dana - do ${formRokDospijeca}`;
      const combinedNapomena = [formBiljeska.trim(), formTroskoviNapomena.trim()]
        .filter(Boolean)
        .join(' | ');

      const res = await saveNewSporAction({
        sud: formSud,
        poslovniBroj: formPoslovniBroj,
        tuzitelj: formOib ? `${formTuzitelj} (OIB:${formOib})` : formTuzitelj,
        oib: formOib,
        vrstaSpora: formVrstaSpora,
        isSutnjaUprave: isSutnjaSelected,
        upIiRjesenje: formPobijaniAkt || (isSutnjaSelected ? 'Šutnja uprave' : ''),
        predmet: formPredmet,
        rjesavatelj: formRjesavatelj || 'Dino Malbaša',
        tuzbaPreuzeta: formattedPreuzeto,
        odgovorNaTuzbu: odgovorEvidencija,
        presudaTroskovi: formPresuda,
        datumZapPresude: formDatumZapPresude,
        aktUpIiPoPresudi: formAktPoPresudi,
        zalbaPresuda: formZalba,
        visokiUpravniSud: formVus,
        vrijednostNapomena: combinedNapomena,
      });

      if (res.success && res.newSpor) {
        const newStatus: SaveSummary['newStatus'] = res.newSpor.isPredVusrh
          ? 'pred_vusrh'
          : res.newSpor.isPresudeno && !res.newSpor.cekaAktPoPresudi
          ? 'rijeseno'
          : 'u_radu';
        setSaveSummary({
          spor: res.newSpor,
          mode: 'created',
          movedToResolved: false,
          movedToVusrh: Boolean(res.newSpor.isPredVusrh),
          newStatus,
          rjesavateljStats: res.rjesavateljStats,
        });
        await onSporSaved({
          spor: res.newSpor,
          mode: 'created',
          movedToResolved: false,
        });
      } else {
        setSaveErrorMsg(res.error || 'Greška pri spremanju novog spora.');
      }
    } catch (err: unknown) {
      setSaveErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const resetImport = () => {
    setSaveSummary(null);
    setSaveErrorMsg('');
    setExtractedData(null);
    setQueuedFiles([]);
    setSelectedTargetSpor(null);
    setImportMode('create_new');
    setShowTargetPicker(false);
  };

  const isZalbaPacket = extractedData?.tipPaketa === 'zalba_vus';
  const isPresudaPacket =
    extractedData?.tipPaketa === 'presuda' || (!isZalbaPacket && Boolean(formPresuda.trim()));
  const previewOfficialStats = useMemo(() => {
    const name = formRjesavatelj.trim();
    if (!name) return null;
    return computeOfficialSporStats(name, sporovi);
  }, [formRjesavatelj, sporovi]);

  // Predikcija novog statusa nakon spremanja
  const willMoveToResolved = useMemo(() => {
    if (!isPresudaPacket) return false;
    if (extractedData?.presudaPodaci?.obvezaDonosenjaAkta && !formAktPoPresudi.toLowerCase().includes('donesen')) {
      return false;
    }
    const pLow = formPresuda.toLowerCase();
    const isAnnulOnlyIi =
      !extractedData?.presudaPodaci?.ponistenoPrvoIDrugo &&
      (pLow.includes('naloženo') || pLow.includes('poništeno ii') || pLow.includes('poništeno rješenje')) &&
      !pLow.includes('i. i ii') &&
      !pLow.includes('i i ii');
    return !isAnnulOnlyIi;
  }, [isPresudaPacket, extractedData, formPresuda, formAktPoPresudi]);

  return (
    <div className="space-y-5">
      {showHeader && (
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <Upload className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Pametni uvoz iz e-Komunikacije (tužbe, presude, rješenja i žalbe)
              </h3>
              <p className="text-2xs text-slate-500 dark:text-slate-400">
                Automatski prepoznaje postojeći spor, čuva rješavatelja i kontekst, prebacuje presuđene sporove u riješene te ažurira evidenciju službenika
              </p>
            </div>
          </div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
            >
              <span>← Natrag na popis sporova</span>
            </button>
          )}
        </div>
      )}

      {/* POTVRDA USPJEŠNOG SPREMANJA S EVIDENCIJOM SLUŽBENIKA */}
      {saveSummary && (
        <div className="p-5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border-2 border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100 space-y-4 shadow-xs animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold">
                  {saveSummary.mode === 'updated'
                    ? `Uspješno ažuriran postojeći spor: ${saveSummary.spor.poslovniBroj} — ${saveSummary.spor.tuzitelj}`
                    : `Novi spor spremljen: ${saveSummary.spor.poslovniBroj} — ${saveSummary.spor.tuzitelj}`}
                </h4>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {saveSummary.movedToResolved && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white font-bold">
                      U radu / Bez presude <ArrowRight className="w-3 h-3" /> Presuđeno / Završeno
                    </span>
                  )}
                  {saveSummary.movedToVusrh && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-purple-600 text-white font-bold">
                      ⚖️ Faza: Pred Visokim upravnim sudom RH (VUSRH)
                    </span>
                  )}
                  {saveSummary.spor.cekaOdgovorNaZalbu && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-600 text-white font-bold">
                      ⏳ Rok za odgovor na žalbu dodan u Radar rokova
                    </span>
                  )}
                  {!saveSummary.movedToResolved && saveSummary.spor.cekaAktPoPresudi && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500 text-white font-bold">
                      ⏳ Dodano u Radar rokova (čeka novo II. rješenje po presudi)
                    </span>
                  )}
                  {saveSummary.spor.presudaTroskovi && (
                    <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-900/60 border border-emerald-300 dark:border-emerald-700 font-semibold">
                      Ishod: {saveSummary.spor.presudaTroskovi}
                    </span>
                  )}
                  {saveSummary.zupPredmetUpdated && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 font-semibold">
                      ✓ Zabilježeno i na povezanom ZUP spisu
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={resetImport}
              className="shrink-0 text-xs px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl transition-colors cursor-pointer"
            >
              + Novi uvoz
            </button>
          </div>

          {/* Ažurirana evidencija službenika */}
          {saveSummary.rjesavateljStats && (
            <div className="p-3.5 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-emerald-200 dark:border-emerald-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <UserCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Evidencija za službenika ažurirana: {saveSummary.rjesavateljStats.rjesavatelj}</span>
                </p>
                <div className="flex flex-wrap items-center gap-2 text-2xs">
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                    Ukupno sporova: {saveSummary.rjesavateljStats.ukupno}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold">
                    ✓ Odbijeno (potvrđeno): {saveSummary.rjesavateljStats.odbijeno}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 font-bold">
                    ✗ Poništeno: {saveSummary.rjesavateljStats.uvazeno}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 font-semibold">
                    Obustavljeno: {saveSummary.rjesavateljStats.obustavljeno}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    U tijeku: {saveSummary.rjesavateljStats.uTijeku}
                  </span>
                  {(saveSummary.rjesavateljStats.odbijeno +
                    saveSummary.rjesavateljStats.uvazeno +
                    saveSummary.rjesavateljStats.obustavljeno) > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white font-bold">
                      Uspješnost: {saveSummary.rjesavateljStats.stopaUspjeha}%
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onOpenSporInTable && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenSporInTable(
                        saveSummary.spor,
                        saveSummary.newStatus === 'pred_vusrh'
                          ? 'vus_u_tijeku'
                          : saveSummary.newStatus === 'rijeseno'
                          ? 'rijeseno'
                          : 'u_radu'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-2xs font-bold transition-colors cursor-pointer"
                  >
                    Otvori spor u tablici →
                  </button>
                )}
                {onFilterByRjesavatelj && saveSummary.rjesavateljStats.rjesavatelj && (
                  <button
                    type="button"
                    onClick={() =>
                      onFilterByRjesavatelj(saveSummary.rjesavateljStats!.rjesavatelj)
                    }
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-2xs font-semibold transition-colors cursor-pointer"
                  >
                    Svi sporovi službenika
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {saveErrorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{saveErrorMsg}</span>
        </div>
      )}

      {/* KORAK 1: ODABIR DATOTEKA ILI MAPE S ONEDRIVE-A */}
      {!extractedData ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* DROPZONE */}
          <div className="lg:col-span-7 space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                if (e.dataTransfer.files) {
                  const newFiles = Array.from(e.dataTransfer.files).filter((f) =>
                    f.name.toLowerCase().endsWith('.pdf')
                  );
                  setQueuedFiles((prev) => [...prev, ...newFiles]);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`p-8 rounded-2xl border-2 border-dashed text-center cursor-pointer transition-all ${
                isDragOver
                  ? 'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/40 scale-[1.01]'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    const newFiles = Array.from(e.target.files);
                    setQueuedFiles((prev) => [...prev, ...newFiles]);
                  }
                }}
              />

              <div className="w-12 h-12 rounded-2xl bg-indigo-100 dark:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-3 shadow-2xs">
                <Upload className="w-6 h-6" />
              </div>

              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Povucite (Drag & Drop) dokumente s e-Komunikacije
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                Podržava <strong>presude i rješenja suda</strong> (automatski pronalazi i ažurira postojeći spor), <strong>nove tužbe</strong>, <strong>žalbe / odluke VUSRH</strong> i <strong>potvrde o preuzimanju</strong>.
              </p>
              <p className="text-2xs text-indigo-600 dark:text-indigo-400 font-semibold mt-2">
                Kliknite za odabir PDF datoteka s računala
              </p>
            </div>

            {isAnalyzing && queuedFiles.length === 0 && (
              <div className="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-200 text-xs font-semibold flex items-center gap-2.5">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{analysisStep || 'Analiza paketa u tijeku...'}</span>
              </div>
            )}

            {queuedFiles.length > 0 && (
              <div className="p-4 bg-white dark:bg-slate-800/90 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Priloženi dokumenti ({queuedFiles.length}):
                  </p>
                  <button
                    type="button"
                    onClick={() => setQueuedFiles([])}
                    className="text-2xs text-rose-600 hover:underline cursor-pointer"
                  >
                    Ukloni sve
                  </button>
                </div>

                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {queuedFiles.map((file, idx) => (
                    <div
                      key={`${file.name}-${idx}`}
                      className="flex items-center justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-300 border border-slate-200/60 dark:border-slate-700/60"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <FileText className="w-4 h-4 text-indigo-500 shrink-0" />
                        <span className="truncate font-medium">{file.name}</span>
                      </div>
                      <span className="text-2xs text-slate-400 shrink-0 ml-2">
                        {(file.size / 1024).toFixed(0)} KB
                      </span>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleAnalyzeFiles}
                  disabled={isAnalyzing}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-all shadow-xs cursor-pointer"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{analysisStep || 'Analiza u tijeku...'}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>Pokreni pametnu analizu i uparivanje</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* BRZI UVOZ IZ ONEDRIVE MAPA I PODMAPA */}
          <div className="lg:col-span-5 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  ⚡ Brzi uvoz iz OneDrive mapa (uklj. podmape)
                </h4>
              </div>
              <button
                type="button"
                onClick={loadOneDriveFolders}
                disabled={loadingFolders}
                className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-white dark:hover:bg-slate-900 transition-colors cursor-pointer"
                title="Osvježi popis mapa"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFolders ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={folderSearch}
                onChange={(e) => setFolderSearch(e.target.value)}
                placeholder="Filtriraj mapu ili podmapu (npr. Ćalušić, presuda)..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {loadingFolders ? (
                <div className="py-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                  <span>Učitavanje mapa...</span>
                </div>
              ) : filteredOneDriveFolders.length === 0 ? (
                <p className="text-2xs text-slate-400 italic py-4 text-center">
                  Nema pronađenih mapa u e_komunikacija sa sudovima.
                </p>
              ) : (
                filteredOneDriveFolders.map((f) => (
                  <div
                    key={f.name}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => handleAnalyzeFromFolder(f.name)}
                      disabled={isAnalyzing || f.pdfCount === 0}
                      className="w-full text-left p-2.5 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 transition-colors text-xs group disabled:opacity-60 disabled:cursor-default cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-slate-800 dark:text-slate-200 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 truncate">
                          {f.name}
                        </p>
                        {f.pdfCount > 0 && (
                          <span className="text-2xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 shrink-0">
                            {f.pdfCount} PDF
                          </span>
                        )}
                      </div>
                      <p className="text-2xs text-slate-400 mt-0.5">
                        Zadnja izmjena: {new Date(f.latestMtime).toLocaleDateString('hr-HR')}
                      </p>
                    </button>

                    {/* Podmape (npr. presuda 1.12.2026) — direktan 1-klik uvoz */}
                    {f.subfolders.length > 0 && (
                      <div className="px-2.5 pb-2 pt-1 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/50 space-y-1">
                        {f.subfolders.map((sf) => (
                          <button
                            key={sf.relativePath}
                            type="button"
                            onClick={() => handleAnalyzeFromFolder(sf.relativePath)}
                            disabled={isAnalyzing}
                            className={`w-full text-left px-2 py-1.5 rounded-lg text-2xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              sf.isPresudaHint
                                ? 'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-900 dark:text-indigo-200 border border-indigo-200/80 dark:border-indigo-800 font-semibold'
                                : 'bg-white hover:bg-slate-100 dark:bg-slate-800/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700'
                            }`}
                          >
                            <span className="truncate flex items-center gap-1.5">
                              <span>{sf.isPresudaHint ? '⚖️' : '📁'}</span>
                              <span className="truncate">{sf.name}</span>
                            </span>
                            <span className="shrink-0 text-[10px] opacity-75">
                              {sf.pdfCount} PDF • {new Date(sf.mtime).toLocaleDateString('hr-HR')}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        /* KORAK 2: PREGLED, KONTEKST POSTOJEĆEG SPORA I POTVRDA SPREMANJA */
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5 shadow-xs animate-in fade-in-50 duration-200">
          {/* ZAGLAVLJE REZULTATA */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {extractedData.tipPaketa === 'presuda' ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 flex items-center gap-1">
                    <Gavel className="w-3.5 h-3.5" />
                    Prepoznata presuda / odluka suda
                  </span>
                ) : extractedData.tipPaketa === 'zalba_vus' ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 flex items-center gap-1">
                    <Scale className="w-3.5 h-3.5" />
                    Žalba / VUSRH paket
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    Nova tužba sa suda
                  </span>
                )}

                {formVrstaSpora === 'Šutnja uprave' && (
                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                    Šutnja uprave
                  </span>
                )}

                {extractedData.izvorMapa && (
                  <span className="text-2xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono">
                    📁 {extractedData.izvorMapa}
                  </span>
                )}
              </div>

              <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {formPoslovniBroj} — {formTuzitelj}
              </h3>
            </div>

            <button
              type="button"
              onClick={resetImport}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-300 underline cursor-pointer self-start sm:self-center"
            >
              Poništi i učitaj drugi paket
            </button>
          </div>

          {/* KARTICA: PREPOZNATI POSTOJEĆI SPOR I OČUVANI KONTEKST */}
          {selectedTargetSpor && importMode === 'update_existing' ? (
            <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/40 border-2 border-indigo-300 dark:border-indigo-700 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-indigo-900 dark:text-indigo-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      Automatski povezano s postojećim sporom u evidenciji!
                    </span>
                    {extractedData.matchInfo?.reasonLabel && (
                      <span className="text-2xs px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-900/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-medium">
                        {extractedData.matchInfo.reasonLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">
                    Promjene će biti <strong>uvedene izravno u postojeći spor</strong> (bez stvaranja duplikata), uz očuvanje rješavatelja, pobijanog akta i dosadašnjeg tijeka postupka.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-2xs">
                  <button
                    type="button"
                    onClick={() => setShowTargetPicker((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 font-semibold hover:bg-indigo-50 cursor-pointer"
                  >
                    Promijeni spor
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode('create_new')}
                    className="px-2.5 py-1 rounded-lg bg-white/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white cursor-pointer"
                  >
                    Spremi kao novi
                  </button>
                </div>
              </div>

              {/* Očuvani kontekst iz postojećeg spora */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-indigo-200/70 dark:border-indigo-800/70">
                  <p className="text-2xs text-slate-400 font-semibold uppercase">Rješavatelj predmeta</p>
                  <p className="font-bold text-slate-900 dark:text-slate-100 mt-0.5 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span>{selectedTargetSpor.rjesavatelj || 'Nije dodijeljen'}</span>
                  </p>
                  {previewOfficialStats && previewOfficialStats.ukupno > 0 && (
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Evidencija: {previewOfficialStats.ukupno} sporova ({previewOfficialStats.odbijeno} odb. / {previewOfficialStats.uvazeno} pon.)
                    </p>
                  )}
                </div>

                <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-indigo-200/70 dark:border-indigo-800/70">
                  <p className="text-2xs text-slate-400 font-semibold uppercase">Pobijani akt & Područje</p>
                  <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate" title={selectedTargetSpor.upIiRjesenje}>
                    {selectedTargetSpor.upIiRjesenje || '-'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Predmet: <strong>{selectedTargetSpor.predmet || '-'}</strong>
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-indigo-200/70 dark:border-indigo-800/70">
                  <p className="text-2xs text-slate-400 font-semibold uppercase">Dosadašnji tijek</p>
                  <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                    Tužba: <strong>{selectedTargetSpor.tuzbaPreuzeta || '-'}</strong>
                  </p>
                  <p className="text-[11px] text-slate-500 truncate" title={selectedTargetSpor.odgovorNaTuzbu}>
                    Odgovor: {selectedTargetSpor.odgovorNaTuzbu || '-'}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-emerald-200 dark:border-emerald-800/70">
                  <p className="text-2xs text-slate-400 font-semibold uppercase">Promjena statusa</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] font-bold">
                    <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300">
                      {selectedTargetSpor.isPredVusrh
                        ? 'Pred VUSRH'
                        : selectedTargetSpor.isPresudeno && !selectedTargetSpor.cekaAktPoPresudi
                        ? 'Presuđeno (I. st.)'
                        : 'Bez presude'}
                    </span>
                    <ArrowRight className="w-3 h-3 text-slate-400" />
                    {isZalbaPacket ? (
                      <span className="px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-200">
                        ⚖️ Pred VUSRH (žalba)
                      </span>
                    ) : isPresudaPacket ? (
                      willMoveToResolved ? (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300">
                          Riješeno / Presuđeno
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300">
                          Čeka II. rješenje
                        </span>
                      )
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        Ažurirano
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <Scale className="w-4 h-4 text-indigo-500 shrink-0" />
                <span>
                  {selectedTargetSpor
                    ? `Odabran način: spremanje kao NOVI spor (prepoznati postojeći spor ${selectedTargetSpor.poslovniBroj} neće biti izmijenjen).`
                    : 'Nije pronađen postojeći spor s ovim brojem — sprema se kao novi spor u evidenciju.'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {selectedTargetSpor && (
                  <button
                    type="button"
                    onClick={() => applyTargetSporContext(selectedTargetSpor, extractedData)}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-2xs font-bold hover:bg-indigo-700 cursor-pointer"
                  >
                    Ažuriraj postojeći ({selectedTargetSpor.poslovniBroj})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowTargetPicker((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-2xs font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  🔗 Ručno poveži s postojećim sporom
                </button>
              </div>
            </div>
          )}

          {/* RUČNI ODABIR POSTOJEĆEG SPORA (ako korisnik želi promijeniti ili povezati) */}
          {showTargetPicker && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-indigo-200 dark:border-indigo-800 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-bold text-slate-800 dark:text-slate-200">
                  Odaberite postojeći spor u koji želite uvesti ovaj paket:
                </p>
                <button
                  type="button"
                  onClick={() => setShowTargetPicker(false)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                value={targetSearch}
                onChange={(e) => setTargetSearch(e.target.value)}
                placeholder="Pretraži po poslovnom broju, tužitelju, OIB-u ili rješavatelju..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                {filteredTargetSporovi.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => applyTargetSporContext(cand, extractedData)}
                    className="w-full text-left px-3 py-2 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-indigo-700 dark:text-indigo-400">
                        {cand.poslovniBroj}
                      </span>{' '}
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        — {cand.tuzitelj}
                      </span>
                      <span className="text-2xs text-slate-400 ml-2">
                        ({cand.rjesavatelj || 'Bez rješavatelja'})
                      </span>
                    </div>
                    <span className="text-2xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      {cand.isPresudeno ? 'Presuđeno' : 'Bez presude'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* DETEKTIRANE DATOTEKE */}
          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200/80 dark:border-slate-700/80 flex flex-wrap gap-2 text-2xs">
            <span className="font-semibold text-slate-500">Prepoznati akti:</span>
            {extractedData.detektiraneDatoteke.presuda && (
              <span className="px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 font-semibold">
                ⚖️ Presuda/Odluka: {extractedData.detektiraneDatoteke.presuda}
              </span>
            )}
            {extractedData.detektiraneDatoteke.potvrda && (
              <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 font-medium">
                ✓ Potvrda primitka: {extractedData.detektiraneDatoteke.potvrda}
              </span>
            )}
            {extractedData.detektiraneDatoteke.dopisNalog && (
              <span className="px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 font-medium">
                ✓ Nalog suda: {extractedData.detektiraneDatoteke.dopisNalog}
              </span>
            )}
            {extractedData.detektiraneDatoteke.tuzba && (
              <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-medium">
                ✓ Tužba: {extractedData.detektiraneDatoteke.tuzba}
              </span>
            )}
            {extractedData.detektiraneDatoteke.zalba && (
              <span className="px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-300 font-medium">
                ✓ Žalba: {extractedData.detektiraneDatoteke.zalba}
              </span>
            )}
          </div>

          {/* POVEZANI ZUP PREDMET U BAZI */}
          {extractedData.povezaniPredmet && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                extractedData.povezaniPredmet.doneseno
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100'
                  : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {extractedData.povezaniPredmet.doneseno ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <LinkIcon className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5">
                  <p className="font-bold">
                    Povezani ZUP predmet u bazi ({extractedData.povezaniPredmet.doneseno ? 'Rješenje doneseno' : 'U radu'}):
                  </p>
                  <p>
                    KLASA: <strong>{extractedData.povezaniPredmet.klasa}</strong>
                    {extractedData.povezaniPredmet.urbroj ? ` • URBROJ: ${extractedData.povezaniPredmet.urbroj}` : ''}
                    {extractedData.povezaniPredmet.sluzbenikIme
                      ? ` • Službenik: ${extractedData.povezaniPredmet.sluzbenikIme}`
                      : ''}
                    {extractedData.povezaniPredmet.ishod ? ` • ${extractedData.povezaniPredmet.ishod}` : ''}
                  </p>
                </div>
              </div>
              <a
                href={`/predmeti/${extractedData.povezaniPredmet.id}`}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-2xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Otvori spis</span>
              </a>
            </div>
          )}

          {/* ISTAKNUTI BLOK ZA ŽALBU NA PRESUDU I POSTUPAK PRED VUSRH */}
          {isZalbaPacket && (
            <div className="p-4 rounded-2xl bg-purple-50/60 dark:bg-purple-950/25 border-2 border-purple-300 dark:border-purple-800 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-purple-900 dark:text-purple-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Scale className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                  <span>Žalba na presudu — faza pred Visokim upravnim sudom RH (VUSRH)</span>
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-2xs">
                  {extractedData.zalbaPodaci?.zaliteljOpis && (
                    <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-800 text-purple-800 dark:text-purple-200 font-semibold">
                      Žalitelj: {extractedData.zalbaPodaci.zaliteljOpis}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-800 text-slate-600 dark:text-slate-300">
                    Zaprimljeno: <strong>{extractedData.datumPreuzimanjaFormat}</strong>
                  </span>
                  {extractedData.zalbaPodaci?.traziOdgovorNaZalbu &&
                    extractedData.zalbaPodaci.rokOdgovorDatum && (
                      <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-bold">
                        ⏳ Rok za odgovor na žalbu: {extractedData.zalbaPodaci.rokOdgovorDatum}
                      </span>
                    )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Žalba na presudu (zapis o žalbi / rok za odgovor):
                  </label>
                  <input
                    type="text"
                    value={formZalba}
                    onChange={(e) => setFormZalba(e.target.value)}
                    placeholder="npr. Žalba tužitelja zaprimljena 2.12.2026. — rok za odgovor 17.12.2026."
                    className="w-full px-3 py-2 rounded-lg border border-purple-300 dark:border-purple-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setFormZalba(
                          `Žalba tužitelja zaprimljena ${extractedData.datumPreuzimanjaFormat} — rok za odgovor na žalbu ${formRokDospijeca}`
                        )
                      }
                      className="text-[10px] px-2 py-0.5 rounded bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200 font-semibold cursor-pointer"
                    >
                      + S rokom za odgovor ({formRokDospijeca})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFormZalba(
                          `Žalba tužitelja zaprimljena ${extractedData.datumPreuzimanjaFormat} — bez odgovora / čeka VUSRH`
                        )
                      }
                      className="text-[10px] px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium cursor-pointer"
                    >
                      Bez roka za odgovor (čeka VUSRH)
                    </button>
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Visoki upravni sud RH (VUSRH — Usž broj / status postupka):
                  </label>
                  <input
                    type="text"
                    value={formVus}
                    onChange={(e) => setFormVus(e.target.value)}
                    placeholder="npr. U tijeku pred VUSRH ili Usž-1234/2026 — u tijeku"
                    className="w-full px-3 py-2 rounded-lg border border-purple-300 dark:border-purple-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                  />
                  <p className="text-[11px] text-purple-700 dark:text-purple-300 mt-1">
                    Predmet će biti označen kao aktivan u fazi <strong>Pred VUSRH (žalba)</strong> sve dok VUSRH ne donese odluku.
                  </p>
                </div>

                {formPresuda && (
                  <div className="md:col-span-2 p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-purple-200/80 dark:border-purple-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      <span className="text-slate-400">Sačuvana I. st. presuda:</span>{' '}
                      <strong className="text-slate-900 dark:text-slate-100">{formPresuda}</strong>
                      {formDatumZapPresude && (
                        <span className="text-slate-500 ml-1.5">
                          (zaprimljeno {formDatumZapPresude})
                        </span>
                      )}
                    </span>
                    <span className="text-2xs px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-200 font-semibold">
                      Nije pravomoćno — uložena žalba
                    </span>
                  </div>
                )}

                {extractedData.zalbaPodaci?.zalbeniRazlozi && (
                  <div className="md:col-span-2 p-3 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-purple-200/70 dark:border-purple-800/60 text-xs space-y-1">
                    <p className="text-2xs font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">
                      Sažetak žalbenih navoda:
                    </p>
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                      {extractedData.zalbaPodaci.zalbeniRazlozi}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ISTAKNUTI BLOK ZA PRESUDU I TROŠKOVE (NA VRHU KAD JE PRESUDA) */}
          {isPresudaPacket && (
            <div className="p-4 rounded-2xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/70 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-emerald-900 dark:text-emerald-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Gavel className="w-4 h-4 text-emerald-600" />
                  <span>Podaci o presudi, troškovima i obvezi postupanja</span>
                </p>
                {extractedData.presudaPodaci?.datumPresude && (
                  <span className="text-2xs px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-slate-600 dark:text-slate-300">
                    Datum presude: <strong>{extractedData.presudaPodaci.datumPresude}</strong>
                    {extractedData.presudaPodaci.sudac ? ` • Sudac: ${extractedData.presudaPodaci.sudac}` : ''}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Presuda / Ishod spora:
                  </label>
                  <input
                    type="text"
                    value={formPresuda}
                    onChange={(e) => setFormPresuda(e.target.value)}
                    placeholder="npr. Odbijena tužba"
                    className="w-full px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-bold"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Datum zaprimanja presude (e-Komunikacija):
                  </label>
                  <input
                    type="text"
                    value={formDatumZapPresude}
                    onChange={(e) => setFormDatumZapPresude(e.target.value)}
                    placeholder="npr. 1.12.2026."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Dosuđeni troškovi protiv Ministarstva:
                  </label>
                  <input
                    type="text"
                    value={formTroskoviNapomena}
                    onChange={(e) => setFormTroskoviNapomena(e.target.value)}
                    placeholder={
                      extractedData.presudaPodaci && !extractedData.presudaPodaci.imaTroskova
                        ? 'Nema dosuđenih troškova (odbijen zahtjev tužitelja)'
                        : 'npr. 1.250,00 EUR - rok 15.1.2027.'
                    }
                    className={`w-full px-3 py-2 rounded-lg border text-slate-900 dark:text-slate-100 ${
                      formTroskoviNapomena.trim()
                        ? 'border-amber-400 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800'
                    }`}
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Akt UP/II po presudi (ako postoji obveza):
                  </label>
                  <input
                    type="text"
                    value={formAktPoPresudi}
                    onChange={(e) => setFormAktPoPresudi(e.target.value)}
                    placeholder="Prazno ako nema obveze donošenja novog akta"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Žalba na presudu:
                  </label>
                  <input
                    type="text"
                    value={formZalba}
                    onChange={(e) => setFormZalba(e.target.value)}
                    placeholder={extractedData.presudaPodaci?.pravniLijekRok || 'Nije podnesena'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Visoki upravni sud (VUSRH):
                  </label>
                  <input
                    type="text"
                    value={formVus}
                    onChange={(e) => setFormVus(e.target.value)}
                    placeholder="Odluka VUSRH (ako postoji)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {extractedData.presudaPodaci?.izreka && (
                <div className="p-3 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-emerald-200/70 dark:border-emerald-800/60 text-xs space-y-1">
                  <p className="text-2xs font-bold uppercase tracking-wider text-slate-400">
                    Izreka odluke suda:
                  </p>
                  <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                    {extractedData.presudaPodaci.izreka}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* OSNOVNI PODACI SPORA & RJEŠAVATELJ */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Rješavatelj (službenik zadužen za predmet):
              </label>
              <input
                type="text"
                list="rjesavatelji-datalist"
                value={formRjesavatelj}
                onChange={(e) => setFormRjesavatelj(e.target.value)}
                placeholder="Odaberite ili upišite službenika..."
                className="w-full px-3 py-2 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/30 text-slate-900 dark:text-slate-100 font-bold"
              />
              <datalist id="rjesavatelji-datalist">
                {rjesavateljiOptions.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Poslovni broj suda:
              </label>
              <input
                type="text"
                value={formPoslovniBroj}
                onChange={(e) => setFormPoslovniBroj(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 font-semibold"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Nadležni sud:
              </label>
              <input
                type="text"
                value={formSud}
                onChange={(e) => setFormSud(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Tužitelj:
              </label>
              <input
                type="text"
                value={formTuzitelj}
                onChange={(e) => setFormTuzitelj(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                OIB tužitelja:
              </label>
              <input
                type="text"
                value={formOib}
                onChange={(e) => setFormOib(e.target.value)}
                placeholder="11-znamenkasti OIB"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Pravno područje / Predmet:
              </label>
              <input
                type="text"
                value={formPredmet}
                onChange={(e) => setFormPredmet(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="md:col-span-2">
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Pobijani akt / Klasa:
              </label>
              <input
                type="text"
                value={formPobijaniAkt}
                onChange={(e) => setFormPobijaniAkt(e.target.value)}
                placeholder="npr. šutnja uprave ili KLASA: UP/II-..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Vrsta spora:
              </label>
              <select
                value={formVrstaSpora}
                onChange={(e) => setFormVrstaSpora(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="Pobijanje rješenja">Pobijanje drugostupanjskog rješenja</option>
                <option value="Šutnja uprave">Šutnja uprave (čl. 24. ZUS)</option>
                <option value="Upravni spor">Ostali upravni sporovi</option>
              </select>
            </div>

            {/* Rok za odgovor na tužbu — prikazuj samo za novu tužbu */}
            {!isPresudaPacket && !isZalbaPacket && (
              <>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Datum primitka (e-Komunikacija):
                  </label>
                  <input
                    type="date"
                    value={formDatumPreuzimanja}
                    onChange={(e) => setFormDatumPreuzimanja(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Zadani rok suda za odgovor na tužbu:
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={formRokDana}
                      onChange={(e) => setFormRokDana(parseInt(e.target.value, 10))}
                      className="w-28 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                    >
                      <option value={30}>30 dana</option>
                      <option value={60}>60 dana</option>
                      <option value={15}>15 dana</option>
                    </select>
                    <span className="text-2xs text-slate-500">➔ Istek:</span>
                    <input
                      type="text"
                      value={formRokDospijeca}
                      onChange={(e) => setFormRokDospijeca(e.target.value)}
                      className="flex-1 px-2.5 py-2 rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 font-bold"
                    />
                  </div>
                </div>
              </>
            )}

            <div className="md:col-span-3">
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                {isZalbaPacket
                  ? 'AI Sažetak žalbe i postupka pred VUSRH:'
                  : isPresudaPacket
                  ? 'AI Sažetak presude i obrazloženja:'
                  : 'AI Sažetak tužbenih navoda:'}
              </label>
              <textarea
                rows={2}
                value={formSazetak}
                onChange={(e) => setFormSazetak(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="md:col-span-3">
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                {importMode === 'update_existing'
                  ? 'Bilješka koja će se dodati u evidenciju spora:'
                  : 'Bilješka / Napomena za evidenciju spora:'}
              </label>
              <textarea
                rows={2}
                value={formBiljeska}
                onChange={(e) => setFormBiljeska(e.target.value)}
                placeholder="Sažetak presude / troškova ili bilješka o stanju predmeta..."
                className="w-full px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/20 text-slate-900 dark:text-slate-100"
              />
              {importMode === 'update_existing' && selectedTargetSpor?.vrijednostNapomena && (
                <p className="text-2xs text-slate-400 mt-1">
                  Postojeća bilješka (bit će sačuvana):{' '}
                  <span className="text-slate-600 dark:text-slate-300">
                    {selectedTargetSpor.vrijednostNapomena}
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* AKCIJSKI GUMBI */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={isSaving}
                className={`w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold text-white disabled:opacity-50 transition-all shadow-xs cursor-pointer ${
                  importMode === 'update_existing'
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Spremanje i ažuriranje evidencije...</span>
                  </>
                ) : importMode === 'update_existing' ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>
                      {isZalbaPacket
                        ? '⚖️ Uvedi žalbu u spor i prebaci u fazu VUSRH'
                        : isPresudaPacket
                        ? '⚖️ Uvedi presudu u postojeći spor i ažuriraj evidenciju'
                        : '💾 Ažuriraj postojeći spor novim podacima'}
                    </span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>💾 Spremi novi spor u evidenciju</span>
                  </>
                )}
              </button>

              {onOpenOdgovorModal && !isPresudaPacket && !isZalbaPacket && (
                <button
                  type="button"
                  onClick={() => {
                    const tempSpor: UpravniSpor = {
                      id: selectedTargetSpor?.id || `temp-${Date.now()}`,
                      rbr: selectedTargetSpor?.rbr || 1,
                      rowNum: selectedTargetSpor?.rowNum || 1,
                      sud: formSud,
                      poslovniBroj: formPoslovniBroj,
                      tuzitelj: formTuzitelj,
                      oib: formOib,
                      predmet: formPredmet,
                      upIiRjesenje: formPobijaniAkt,
                      tuzbaPreuzeta: formDatumPreuzimanja,
                      rokDatum: formRokDospijeca,
                      odgovorNaTuzbu: selectedTargetSpor?.odgovorNaTuzbu || '',
                      presudaTroskovi: formPresuda,
                      datumZapPresude: formDatumZapPresude,
                      zalbaPresuda: formZalba,
                      visokiUpravniSud: formVus,
                      aktUpIiPoPresudi: formAktPoPresudi,
                      rjesavatelj: formRjesavatelj,
                      vrijednostNapomena: formBiljeska || formSazetak,
                      isSutnjaUprave: formVrstaSpora.toLowerCase().includes('šutnja'),
                      isOdgovoreno: false,
                      isPresudeno: !!formPresuda,
                      fazaOpis: 'U radu',
                      danaDoRoka: formRokDana,
                      hitnost: 'hitno',
                      povezanoRjesenje: extractedData.povezaniPredmet || null,
                    };
                    onOpenOdgovorModal(tempSpor);
                  }}
                  className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition-colors shadow-2xs cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>📄 Sastavi odgovor na tužbu (.docx)</span>
                </button>
              )}
            </div>

            <div className="text-2xs text-slate-500">
              {importMode === 'update_existing'
                ? 'Ažurira postojeći spor, statistiku i evidenciju službenika.'
                : 'Predmet se odmah prikazuje u Radaru rokova i Tablici sporova.'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
