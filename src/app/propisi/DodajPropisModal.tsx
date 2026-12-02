'use client';

import { useState, useRef } from 'react';
import { ModalBackdrop } from '@/components/ModalBackdrop';
import {
  X,
  Globe,
  UploadCloud,
  FileText,
  Scale,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Layers,
  Tag,
  BookOpen,
  Hash,
  FolderOpen,
  Trash2,
} from 'lucide-react';
import {
  previewPropisImportAction,
  confirmPublishPropisAction,
} from '@/app/actions/propisiActions';
import type { PropisDef } from '@/lib/propisi-config';
import type { ParsedPropisArticle } from '@/lib/propisi-importer';

interface DodajPropisModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (naziv: string, savedCount: number) => void;
}

const PODRUCJA_OPCIJE: PropisDef['podrucje'][] = [
  'Opći upravni propisi',
  'Vodno pravo i naknade',
  'Gradnja, prostor i ozakonjenje',
  'Porezi i pristojbe',
  'Građansko, stvarno i zemljišnoknjižno pravo',
  'Promet, infrastruktura i posebni propisi',
];

const TIPOVI_OPCIJE: PropisDef['tip'][] = ['Zakon', 'Uredba', 'Pravilnik', 'Pravila'];

export function DodajPropisModal({ isOpen, onClose, onSuccess }: DodajPropisModalProps) {
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [tab, setTab] = useState<'url' | 'file' | 'text'>('url');

  // Korak 1: ulazni podaci
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Opcionalne smjernice
  const [hintNaziv, setHintNaziv] = useState('');
  const [hintPodrucje, setHintPodrucje] = useState<string>('');
  const [hintTip, setHintTip] = useState<string>('');
  const [hintNn, setHintNn] = useState('');

  // Korak 2: pregled i uređivanje
  const [naziv, setNaziv] = useState('');
  const [kratica, setKratica] = useState('');
  const [tip, setTip] = useState<PropisDef['tip']>('Zakon');
  const [podrucje, setPodrucje] = useState<PropisDef['podrucje']>('Opći upravni propisi');
  const [nn, setNn] = useState('');
  const [opis, setOpis] = useState('');
  const [sourceUrl, setSourceUrl] = useState<string | undefined>(undefined);
  const [articles, setArticles] = useState<ParsedPropisArticle[]>([]);
  const [alreadyExists, setAlreadyExists] = useState(false);
  const [existingArticleCount, setExistingArticleCount] = useState(0);
  const [replaceExisting, setReplaceExisting] = useState(false);

  // Statusi
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleReset = () => {
    setStep('input');
    setUrl('');
    setFile(null);
    setRawText('');
    setHintNaziv('');
    setHintPodrucje('');
    setHintTip('');
    setHintNn('');
    setNaziv('');
    setKratica('');
    setTip('Zakon');
    setPodrucje('Opći upravni propisi');
    setNn('');
    setOpis('');
    setSourceUrl(undefined);
    setArticles([]);
    setAlreadyExists(false);
    setExistingArticleCount(0);
    setReplaceExisting(false);
    setErrorMsg(null);
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
      setErrorMsg(null);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
      setErrorMsg(null);
    }
  };

  const handleStartParse = async () => {
    setErrorMsg(null);
    if (tab === 'url' && !url.trim()) {
      setErrorMsg('Molimo unesite poveznicu (URL) s narodne-novine.nn.hr ili zakon.hr.');
      return;
    }
    if (tab === 'file' && !file) {
      setErrorMsg('Molimo priložite datoteku propisa (PDF, Word ili TXT).');
      return;
    }
    if (tab === 'text' && rawText.trim().length < 50) {
      setErrorMsg('Molimo zalijepite tekst propisa (minimalno 50 znakova).');
      return;
    }

    setIsAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append('mode', tab);
      if (tab === 'url') fd.append('url', url.trim());
      if (tab === 'file' && file) fd.append('file', file);
      if (tab === 'text') fd.append('rawText', rawText);
      if (hintNaziv.trim()) fd.append('hintNaziv', hintNaziv.trim());
      if (hintPodrucje) fd.append('hintPodrucje', hintPodrucje);
      if (hintTip) fd.append('hintTip', hintTip);
      if (hintNn.trim()) fd.append('hintNn', hintNn.trim());

      const res = await previewPropisImportAction(fd);

      if (res.error || !res.success || !res.articles) {
        setErrorMsg(res.error || 'Obrada propisa nije uspjela.');
        return;
      }

      setNaziv(res.naziv || '');
      setKratica(res.kratica || '');
      setTip(res.tip || 'Zakon');
      setPodrucje(res.podrucje || 'Opći upravni propisi');
      setNn(res.nn || '');
      setOpis(res.opis || '');
      setSourceUrl(res.url);
      setArticles(res.articles);
      setAlreadyExists(Boolean(res.alreadyExists));
      setExistingArticleCount(res.existingArticleCount || 0);
      setReplaceExisting(false);
      setStep('preview');
    } catch (err: any) {
      setErrorMsg(err.message || 'Neočekivana greška prilikom obrade propisa.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRemoveArticle = (index: number) => {
    setArticles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleConfirmPublish = async () => {
    setErrorMsg(null);
    if (!naziv.trim()) {
      setErrorMsg('Naziv propisa ne smije biti prazan.');
      return;
    }
    if (articles.length === 0) {
      setErrorMsg('Propis mora sadržavati barem jedan članak.');
      return;
    }
    if (alreadyExists && !replaceExisting) {
      setErrorMsg(
        'Propis istog naziva već postoji u bazi. Označite kvačicu za zamjenu ili promijenite naziv.'
      );
      return;
    }

    setIsPublishing(true);
    try {
      const res = await confirmPublishPropisAction({
        naziv: naziv.trim(),
        kratica: kratica.trim(),
        tip,
        podrucje,
        nn: nn.trim(),
        opis: opis.trim(),
        url: sourceUrl,
        articles,
        replaceExisting,
      });

      if (res.error || !res.success) {
        setErrorMsg(res.error || 'Nije uspjelo spremanje propisa u bazu.');
        return;
      }

      onSuccess(res.naziv || naziv.trim(), res.savedCount || articles.length);
      handleReset();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Neočekivana greška prilikom spremanja u bazu propisa.');
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <ModalBackdrop
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/60 backdrop-blur-[2px] animate-in fade-in duration-150"
      disabled={isAnalyzing || isPublishing}
      onClose={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
      >
        {/* ZAGLAVLJE */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Dodaj propis u Bazu propisa
                </h2>
                <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-md bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-700/60">
                  {step === 'input' ? 'Korak 1/2' : 'Korak 2/2: Pregled'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {step === 'input'
                  ? 'Uvezite zakon, uredbu ili pravilnik s Narodnih novina / Zakon.hr, iz datoteke ili lijepljenjem teksta.'
                  : 'Provjerite metapodatke i raščlanjene članke prije generiranja 768-dim vektora za RAG pretragu.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => !isAnalyzing && !isPublishing && onClose()}
            disabled={isAnalyzing || isPublishing}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            title="Zatvori"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* GREŠKA ALERT */}
        {errorMsg && (
          <div className="mx-6 mt-4 p-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5 shadow-xs">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold">Upozorenje / Greška:</p>
              <p className="mt-0.5">{errorMsg}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-rose-500 hover:text-rose-700 text-xs font-bold underline"
            >
              U redu
            </button>
          </div>
        )}

        {/* TIJELO MODALA */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {step === 'input' ? (
            <div className="space-y-5">
              {/* Tabovi izvora */}
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setTab('url');
                    setErrorMsg(null);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                    tab === 'url'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Link (Narodne novine / Zakon.hr)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('file');
                    setErrorMsg(null);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                    tab === 'file'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  Datoteka (PDF / Word / TXT)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('text');
                    setErrorMsg(null);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                    tab === 'text'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Zalijepi tekst propisa
                </button>
              </div>

              {/* TAB 1: URL */}
              {tab === 'url' && (
                <div className="space-y-2.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                    Poveznica na službeni ili pročišćeni tekst propisa:
                  </label>
                  <input
                    type="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://narodne-novine.nn.hr/clanci/sluzbeni/... ili https://www.zakon.hr/z/..."
                    className="w-full px-3.5 py-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:outline-none"
                  />
                  <div className="p-3 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-100 dark:border-blue-900/50 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                    <p className="font-semibold text-blue-800 dark:text-blue-300">
                      Podržani portali s automatskim prepoznavanjem glava, dijelova, članaka i priloga:
                    </p>
                    <p>
                      • <strong>Narodne novine</strong>:{' '}
                      <code className="text-[11px]">https://narodne-novine.nn.hr/clanci/sluzbeni/...</code>
                    </p>
                    <p>
                      • <strong>Zakon.hr</strong>:{' '}
                      <code className="text-[11px]">https://www.zakon.hr/z/...</code> (pročišćeni tekst)
                    </p>
                  </div>
                </div>
              )}

              {/* TAB 2: DATOTEKA */}
              {tab === 'file' && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={handleFileDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all ${
                    isDragOver
                      ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20'
                      : file
                      ? 'border-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 hover:border-blue-400'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.txt"
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                  {file ? (
                    <div className="flex flex-col items-center gap-2">
                      <div className="w-12 h-12 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                        <CheckCircle2 className="w-6 h-6" />
                      </div>
                      <p className="font-semibold text-slate-900 dark:text-white text-sm">
                        {file.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Veličina: {(file.size / 1024).toFixed(1)} KB &bull; Kliknite za zamjenu datoteke
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2">
                      <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                        <UploadCloud className="w-6 h-6" />
                      </div>
                      <p className="font-semibold text-slate-800 dark:text-slate-200 text-sm">
                        Povucite datoteku ovdje ili{' '}
                        <span className="text-blue-600 underline">kliknite za odabir</span>
                      </p>
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        Podržano: PDF (digitalni i skenirani), Word (.docx, .doc) i TXT
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: TEKST */}
              {tab === 'text' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                    <span>Cjeloviti tekst propisa (s oznakama Članak 1., Članak 2. ...):</span>
                    <span className="text-[11px] text-slate-400">{rawText.length} znakova</span>
                  </label>
                  <textarea
                    rows={9}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Zalijepite ovdje tekst zakona, uredbe ili pravilnika..."
                    className="w-full p-3 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:outline-none font-mono"
                  />
                </div>
              )}

              {/* OPCIONALNE SMJERNICE */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/60 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Smjernice (opcionalno — automatski se prepoznaje ako ostavite prazno)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1 mb-1">
                      <BookOpen className="w-3 h-3" />
                      Naziv propisa
                    </label>
                    <input
                      type="text"
                      value={hintNaziv}
                      onChange={(e) => setHintNaziv(e.target.value)}
                      placeholder="npr. Zakon o zaštiti okoliša"
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1 mb-1">
                      <Hash className="w-3 h-3" />
                      Narodne novine (NN)
                    </label>
                    <input
                      type="text"
                      value={hintNn}
                      onChange={(e) => setHintNn(e.target.value)}
                      placeholder="npr. NN 155/23"
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1 mb-1">
                      <Tag className="w-3 h-3" />
                      Pravno područje
                    </label>
                    <select
                      value={hintPodrucje}
                      onChange={(e) => setHintPodrucje(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none"
                    >
                      <option value="">Automatska detekcija područja</option>
                      {PODRUCJA_OPCIJE.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1 mb-1">
                      <Layers className="w-3 h-3" />
                      Tip akta
                    </label>
                    <select
                      value={hintTip}
                      onChange={(e) => setHintTip(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none"
                    >
                      <option value="">Automatska detekcija tipa</option>
                      {TIPOVI_OPCIJE.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* =================== KORAK 2: PREGLED I POTVRDA =================== */
            <div className="space-y-4">
              {/* Upozorenje ako propis već postoji */}
              {alreadyExists && (
                <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">
                        Propis „{naziv}” već postoji u bazi ({existingArticleCount} članaka).
                      </p>
                      <p className="mt-0.5 opacity-90">
                        Možete zamijeniti postojeću verziju novim tekstom ili promijeniti naziv propisa ispod.
                      </p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 pt-1 cursor-pointer select-none font-semibold">
                    <input
                      type="checkbox"
                      checked={replaceExisting}
                      onChange={(e) => setReplaceExisting(e.target.checked)}
                      className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                    />
                    <span>Zamijeni postojeći propis u bazi ovom novom verzijom</span>
                  </label>
                </div>
              )}

              {/* Metapodaci propisa */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80">
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                    Službeni naziv propisa *
                  </label>
                  <input
                    type="text"
                    value={naziv}
                    onChange={(e) => setNaziv(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                    Kratica *
                  </label>
                  <input
                    type="text"
                    value={kratica}
                    onChange={(e) => setKratica(e.target.value.toUpperCase())}
                    placeholder="npr. ZIPBP"
                    className="w-full px-3 py-1.5 text-xs font-bold uppercase bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                    Pravno područje
                  </label>
                  <select
                    value={podrucje}
                    onChange={(e) => setPodrucje(e.target.value as PropisDef['podrucje'])}
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none"
                  >
                    {PODRUCJA_OPCIJE.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                    Tip propisa
                  </label>
                  <select
                    value={tip}
                    onChange={(e) => setTip(e.target.value as PropisDef['tip'])}
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none"
                  >
                    {TIPOVI_OPCIJE.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                    Službene objave (NN)
                  </label>
                  <input
                    type="text"
                    value={nn}
                    onChange={(e) => setNn(e.target.value)}
                    placeholder="npr. NN 155/23"
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block mb-1">
                    Kratki opis propisa (opcionalno)
                  </label>
                  <input
                    type="text"
                    value={opis}
                    onChange={(e) => setOpis(e.target.value)}
                    placeholder="Sažeti opis predmeta uređenja propisa..."
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>

              {/* Pregled raščlanjenih članaka */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-blue-600" />
                    <span>Raščlanjeni članci i prilozi ({articles.length})</span>
                  </h3>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-200 dark:border-emerald-800">
                    768-dim RAG vektori (match_zakoni)
                  </span>
                </div>

                <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-950/40">
                  {articles.map((art, idx) => (
                    <div
                      key={`${art.clanak_broj}-${idx}`}
                      className="p-3 hover:bg-slate-50/80 dark:hover:bg-slate-900/60 transition-colors flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        {art.struktura && (
                          <div className="flex items-center gap-1 text-[10px] text-slate-400 truncate">
                            <FolderOpen className="w-3 h-3 text-blue-500/70 shrink-0" />
                            <span className="truncate">{art.struktura}</span>
                          </div>
                        )}
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[11px] font-mono font-bold rounded border border-slate-200 dark:border-slate-700">
                            {art.clanak_broj}
                          </span>
                          {art.naslov && (
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {art.naslov}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                          {art.tekst}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveArticle(idx)}
                        className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors shrink-0"
                        title="Ukloni ovaj članak iz uvoza"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* PODNOŽJE MODALA */}
        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/40">
          {step === 'input' ? (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={isAnalyzing}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
              >
                Odustani
              </button>

              <button
                type="button"
                onClick={handleStartParse}
                disabled={isAnalyzing}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.98] transition-all flex items-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Dohvaćam i raščlanjujem članke...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Raščlani i pripremi za uvoz &rarr;</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('input')}
                disabled={isPublishing}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Natrag na unos
              </button>

              <button
                type="button"
                onClick={handleConfirmPublish}
                disabled={isPublishing || articles.length === 0}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] transition-all flex items-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isPublishing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Generiram 768-dim vektore i spremam u bazu...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Potvrdi i spremi ({articles.length} čl.) u Bazu propisa</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </ModalBackdrop>
  );
}
