'use client';

import React, { useMemo } from 'react';
import { ModalBackdrop } from '@/components/ModalBackdrop';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  HelpCircle,
  Clock,
  RefreshCw,
  ExternalLink,
  BookOpen,
  Layers,
  ShieldCheck,
  Loader2,
  Globe,
  Download,
  Check,
} from 'lucide-react';
import type { PropisiStatusFile, PropisCheckStatus } from '@/lib/propisi-checker';
import type { PropisiFeedback } from './PropisiStatusCard';

interface PropisiStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: PropisiStatusFile | null;
  isRefreshing: boolean;
  syncingKey: string | null;
  onRefresh: () => Promise<void>;
  onSyncPropis: (kratica: string) => Promise<void>;
  onAcknowledgeNn: (naziv: string, liveNn: string, kratica: string) => Promise<void>;
  feedback: PropisiFeedback | null;
}

const STATUS_SORT_ORDER: Record<PropisCheckStatus, number> = {
  ZASTARJELO: 0,
  UPOZORENJE: 1,
  NIJE_PROVJERENO: 2,
  AZURNO: 3,
};

export function PropisiStatusModal({
  isOpen,
  onClose,
  status,
  isRefreshing,
  syncingKey,
  onRefresh,
  onSyncPropis,
  onAcknowledgeNn,
  feedback,
}: PropisiStatusModalProps) {
  const sortedResults = useMemo(() => {
    const list = status?.results ?? [];
    return [...list].sort(
      (a, b) => (STATUS_SORT_ORDER[a.status] ?? 9) - (STATUS_SORT_ORDER[b.status] ?? 9)
    );
  }, [status?.results]);

  if (!isOpen) return null;

  const totalPropisiCount = sortedResults.length;
  const outdatedCount =
    status?.outdatedCount ?? sortedResults.filter((r) => r.status === 'ZASTARJELO').length;
  const warningCount =
    status?.warningCount ?? sortedResults.filter((r) => r.status === 'UPOZORENJE').length;
  const unverifiedCount =
    status?.unverifiedCount ?? sortedResults.filter((r) => r.status === 'NIJE_PROVJERENO').length;
  const verifiedCount = status?.verifiedCount ?? Math.max(0, totalPropisiCount - unverifiedCount);
  const upToDateCount = sortedResults.filter((r) => r.status === 'AZURNO').length;
  const allUpToDate = Boolean(status) && outdatedCount === 0 && warningCount === 0;
  const totalArticles = status?.totalArticlesInDb ?? 0;

  const checkedAtStr = status?.checkedAt
    ? new Date(status.checkedAt).toLocaleString('hr-HR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Nije provjereno';

  return (
    <ModalBackdrop
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClose={onClose}
    >
      <div
        className="relative w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                Status i provjera ažurnosti propisa
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Usporedba s Narodnim novinama putem portala Zakon.hr ({verifiedCount} povezanih od {totalPropisiCount} propisa)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Zatvori prozor"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1">
          {/* Main Status Banner */}
          <div
            className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              allUpToDate
                ? 'bg-emerald-50/90 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-start gap-3">
              {allUpToDate ? (
                <div className="p-2 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
              ) : (
                <div className="p-2 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5">
                  <AlertTriangle className="w-6 h-6" />
                </div>
              )}
              <div>
                <h3 className="font-bold text-base">
                  {!status
                    ? 'Provjera još nije pokrenuta'
                    : outdatedCount > 0
                      ? `Dostupne nove NN izmjene za ${outdatedCount} ${outdatedCount === 1 ? 'propis' : 'propisa'}`
                      : warningCount > 0
                        ? `${upToDateCount}/${verifiedCount} provjerenih propisa ažurno (${warningCount} upozorenja)`
                        : `Svi provjereni propisi (${upToDateCount}/${verifiedCount}) su ažurni s Narodnim novinama`}
                </h3>
                <p className="text-xs opacity-90 mt-1 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 shrink-0 opacity-75" />
                  <span>
                    Stanje portala zakon.hr: {status?.portalInfo || 'Narodne novine / zakon.hr'}
                  </span>
                </p>
                <div className="flex items-center gap-2 mt-1.5 text-[11px] opacity-80">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span>Zadnja provjera: {checkedAtStr}</span>
                </div>
              </div>
            </div>

            {/* Quick action button inside banner */}
            <button
              onClick={onRefresh}
              disabled={isRefreshing || Boolean(syncingKey)}
              className={`shrink-0 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-medium text-xs transition-all shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                allUpToDate
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white disabled:bg-emerald-400'
                  : 'bg-amber-600 hover:bg-amber-700 text-white disabled:bg-amber-400'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Provjeravam zakon.hr...' : 'Provjeri ažurnost sada'}</span>
            </button>
          </div>

          {/* Feedback message banner if present */}
          {feedback && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 animate-in fade-in ${
                feedback.type === 'error'
                  ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
                  : feedback.type === 'warning'
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200'
              }`}
            >
              {feedback.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              ) : feedback.type === 'warning' ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Stats Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400">
                <BookOpen className="w-4 h-4" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                  Automatska provjera
                </div>
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {verifiedCount} / {totalPropisiCount} propisa
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
              <div
                className={`p-2 rounded-lg ${
                  outdatedCount > 0
                    ? 'bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400'
                    : 'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {outdatedCount > 0 ? (
                  <AlertTriangle className="w-4 h-4" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                  Stanje usklađenosti
                </div>
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {upToDateCount} ažurno
                  {outdatedCount > 0 ? ` • ${outdatedCount} za ažuriranje` : ''}
                  {warningCount > 0 ? ` • ${warningCount} up.` : ''}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
              <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-400">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                  Indeksirano u bazi
                </div>
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {totalArticles} članaka
                </div>
              </div>
            </div>
          </div>

          {/* Table of Regulations */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Pojedinačni status propisa u bazi
              </h4>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                Izmjene i upozorenja prikazani su na vrhu popisa
              </span>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800/80">
              {sortedResults.length > 0 ? (
                sortedResults.map((r) => {
                  const isOutdated = r.status === 'ZASTARJELO';
                  const isWarning = r.status === 'UPOZORENJE';
                  const isUnverified = r.status === 'NIJE_PROVJERENO';

                  return (
                    <div
                      key={`${r.kratica}-${r.naziv}`}
                      className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        isOutdated
                          ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/70 dark:hover:bg-red-950/25'
                          : isWarning
                            ? 'bg-amber-50/40 dark:bg-amber-950/15 hover:bg-amber-50/70 dark:hover:bg-amber-950/25'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start sm:items-center gap-3 min-w-0">
                        <span className="px-2 py-1 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 text-blue-700 dark:text-blue-300 font-bold text-xs shrink-0">
                          {r.kratica}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {r.naziv}
                            </span>
                            {r.provjeraUrl && (
                              <a
                                href={r.provjeraUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors p-0.5"
                                title="Otvori službeni tekst propisa"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-x-2 gap-y-0.5 mt-0.5 flex-wrap">
                            <span>
                              U bazi:{' '}
                              <strong className="text-slate-700 dark:text-slate-300 font-medium">
                                {r.bazaNn || '—'}
                              </strong>
                            </span>
                            {isOutdated && r.liveNn && (
                              <span className="text-red-700 dark:text-red-300 font-semibold">
                                • Na snazi: {r.liveNn}
                              </span>
                            )}
                            {r.naSnaziOd && (
                              <span className="text-slate-400 dark:text-slate-500">
                                ({r.naSnaziOd})
                              </span>
                            )}
                          </div>
                          {(isOutdated || isWarning || isUnverified) && r.napomena && (
                            <p
                              className={`text-[11px] mt-1 ${
                                isOutdated
                                  ? 'text-red-700 dark:text-red-300 font-medium'
                                  : isWarning
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {r.napomena}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center flex-wrap justify-end">
                        <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                          {r.dbClanciCount} čl.
                        </span>
                        {isOutdated ? (
                          <>
                            {r.canAutoSync ? (
                              <button
                                type="button"
                                onClick={() => onSyncPropis(r.kratica)}
                                disabled={isRefreshing || Boolean(syncingKey)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                                title="Preuzmi najnoviji pročišćeni tekst sa zakon.hr i ažuriraj bazu"
                              >
                                {syncingKey === r.kratica ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    <span>Ažuriram...</span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="w-3 h-3" />
                                    <span>Prihvati izmjene</span>
                                  </>
                                )}
                              </button>
                            ) : r.liveNn ? (
                              <button
                                type="button"
                                onClick={() => onAcknowledgeNn(r.naziv, r.liveNn, r.kratica)}
                                disabled={isRefreshing || Boolean(syncingKey)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                                title="Potvrdi važeću NN oznaku ako je tekst propisa već ažuriran u bazi"
                              >
                                {syncingKey === r.kratica ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    <span>Spremam...</span>
                                  </>
                                ) : (
                                  <>
                                    <Check className="w-3 h-3" />
                                    <span>Potvrdi NN</span>
                                  </>
                                )}
                              </button>
                            ) : null}
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                              <AlertTriangle className="w-3 h-3 text-red-600 dark:text-red-400" />
                              <span>Nova NN izmjena</span>
                            </span>
                          </>
                        ) : isWarning ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            <AlertCircle className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                            <span>Provjera neuspjela</span>
                          </span>
                        ) : isUnverified ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            <HelpCircle className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                            <span>Lokalni izvor</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            <span>Ažurno</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="p-8 text-center text-slate-400 text-sm">
                  Kliknite „Provjeri ažurnost sada“ za prvu provjeru propisa na portalu zakon.hr.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Provjera uspoređuje NN objave na zakon.hr s bazom i pohranjuje rezultat u Supabase (radi i na Vercelu).
          </div>
          <div className="flex items-center justify-end gap-2.5">
            <button
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
            >
              Zatvori
            </button>
            <button
              onClick={onRefresh}
              disabled={isRefreshing || Boolean(syncingKey)}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition-all disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
            >
              {isRefreshing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Provjeravam propise...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Provjeri ažurnost sada</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </ModalBackdrop>
  );
}
