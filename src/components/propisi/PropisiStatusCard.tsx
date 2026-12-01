'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, AlertTriangle, Clock, RefreshCw, Eye, AlertCircle } from 'lucide-react';
import type { PropisiStatusFile } from '@/lib/propisi-checker';
import {
  refreshPropisiStatusAction,
  syncPropisFromZakonHrAction,
  acknowledgePropisNnAction,
} from '@/app/actions/propisiActions';
import { PropisiStatusModal } from './PropisiStatusModal';

interface PropisiStatusCardProps {
  initialStatus: PropisiStatusFile | null;
}

export interface PropisiFeedback {
  text: string;
  type: 'success' | 'warning' | 'error';
}

export function PropisiStatusCard({ initialStatus }: PropisiStatusCardProps) {
  const router = useRouter();
  const [status, setStatus] = useState<PropisiStatusFile | null>(initialStatus);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<PropisiFeedback | null>(null);

  useEffect(() => {
    if (initialStatus) {
      setStatus(initialStatus);
    }
  }, [initialStatus]);

  const handleRefresh = async () => {
    if (isRefreshing || syncingKey) return;
    setIsRefreshing(true);
    setFeedback(null);

    try {
      const res = await refreshPropisiStatusAction();
      if (res.success && res.status) {
        setStatus(res.status);
        const hasIssues =
          (res.status.outdatedCount ?? 0) > 0 || (res.status.warningCount ?? 0) > 0;
        setFeedback({
          text: res.message || 'Provjera ažurnosti propisa je dovršena.',
          type: hasIssues ? 'warning' : 'success',
        });
        router.refresh();
      } else {
        setFeedback({
          text: res.error || 'Neuspjela provjera ažurnosti propisa.',
          type: 'error',
        });
      }
    } catch (err: any) {
      setFeedback({
        text: err?.message || 'Neočekivana greška pri provjeri ažurnosti.',
        type: 'error',
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSyncPropis = async (kratica: string) => {
    if (isRefreshing || syncingKey) return;
    setSyncingKey(kratica);
    setFeedback(null);

    try {
      const res = await syncPropisFromZakonHrAction(kratica);
      if (res.success && res.status) {
        setStatus(res.status);
        setFeedback({
          text: res.message || `${kratica} uspješno ažuriran u bazi.`,
          type: 'success',
        });
        router.refresh();
      } else {
        setFeedback({
          text: res.error || `Nije uspjelo ažuriranje propisa ${kratica}.`,
          type: 'error',
        });
      }
    } catch (err: any) {
      setFeedback({
        text: err?.message || `Neočekivana greška pri ažuriranju propisa ${kratica}.`,
        type: 'error',
      });
    } finally {
      setSyncingKey(null);
    }
  };

  const handleAcknowledgeNn = async (naziv: string, liveNn: string, kratica: string) => {
    if (isRefreshing || syncingKey) return;
    setSyncingKey(kratica);
    setFeedback(null);

    try {
      const res = await acknowledgePropisNnAction(naziv, liveNn);
      if (res.success && res.status) {
        setStatus(res.status);
        setFeedback({
          text: res.message || `NN oznaka za ${kratica} je potvrđena.`,
          type: 'success',
        });
        router.refresh();
      } else {
        setFeedback({
          text: res.error || `Nije uspjelo potvrđivanje NN oznake za ${kratica}.`,
          type: 'error',
        });
      }
    } catch (err: any) {
      setFeedback({
        text: err?.message || `Neočekivana greška pri potvrđivanju NN oznake.`,
        type: 'error',
      });
    } finally {
      setSyncingKey(null);
    }
  };

  const results = status?.results ?? [];
  const totalCount = results.length;
  const outdatedCount =
    status?.outdatedCount ?? results.filter((r) => r.status === 'ZASTARJELO').length;
  const warningCount =
    status?.warningCount ?? results.filter((r) => r.status === 'UPOZORENJE').length;
  const unverifiedCount =
    status?.unverifiedCount ?? results.filter((r) => r.status === 'NIJE_PROVJERENO').length;
  const verifiedCount = status?.verifiedCount ?? Math.max(0, totalCount - unverifiedCount);
  const upToDateCount = results.filter((r) => r.status === 'AZURNO').length;
  const allUpToDate = Boolean(status) && outdatedCount === 0 && warningCount === 0;

  const checkedAtStr = status?.checkedAt
    ? new Date(status.checkedAt).toLocaleString('hr-HR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Nije provjereno';

  const headline = !status
    ? 'Status ažurnosti s NN još nije provjeren'
    : outdatedCount > 0
      ? `Dostupne nove NN izmjene za ${outdatedCount} ${outdatedCount === 1 ? 'propis' : 'propisa'}`
      : warningCount > 0
        ? `${upToDateCount}/${verifiedCount} provjerenih ažurno (${warningCount} upozorenja)`
        : `Svi provjereni propisi (${upToDateCount}/${verifiedCount}) ažurni su s NN`;

  const cardTone = allUpToDate
    ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/80 text-emerald-900 dark:text-emerald-200'
    : outdatedCount > 0
      ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800/80 text-amber-900 dark:text-amber-200'
      : 'bg-slate-50/90 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200';

  const dividerTone = allUpToDate
    ? 'border-emerald-200/60 dark:border-emerald-800/60'
    : outdatedCount > 0
      ? 'border-amber-200/70 dark:border-amber-800/60'
      : 'border-slate-200 dark:border-slate-700';

  return (
    <>
      <div className="flex flex-col items-stretch sm:items-end gap-1.5">
        <div
          className={`group relative flex items-center gap-3 px-4 py-2.5 rounded-xl border text-xs font-medium transition-all shadow-sm ${cardTone}`}
        >
          {/* Clickable Area to open Modal */}
          <div
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2.5 cursor-pointer flex-1"
            title="Kliknite za detaljni pregled ažurnosti propisa po NN objavama"
          >
            {allUpToDate ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}

            <div>
              <div className="font-semibold flex items-center gap-1.5">
                <span>{isRefreshing ? 'Provjeravam stanje u NN / zakon.hr...' : headline}</span>
                <Eye className="w-3 h-3 opacity-0 group-hover:opacity-60 transition-opacity" />
              </div>
              <div className="text-[11px] opacity-80 flex items-center gap-1 mt-0.5">
                <Clock className="w-3 h-3 shrink-0" />
                <span>Zadnja provjera: {checkedAtStr}</span>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className={`flex items-center gap-1.5 pl-2 border-l ${dividerTone}`}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleRefresh();
              }}
              disabled={isRefreshing}
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                allUpToDate
                  ? 'text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/50'
                  : 'text-amber-700 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-900/50'
              } disabled:opacity-50`}
              title="Ručno provjeri stanje propisa na zakon.hr / Narodne novine"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                allUpToDate
                  ? 'bg-emerald-100/80 dark:bg-emerald-900/60 hover:bg-emerald-200 dark:hover:bg-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-amber-100/80 dark:bg-amber-900/60 hover:bg-amber-200 dark:hover:bg-amber-800 text-amber-800 dark:text-amber-200'
              }`}
            >
              Detalji
            </button>
          </div>
        </div>

        {/* Inline feedback on the card if user triggered refresh directly without opening modal */}
        {feedback && !isModalOpen && (
          <div
            className={`text-[11px] px-2.5 py-1 rounded-lg border flex items-center gap-1.5 ${
              feedback.type === 'error'
                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                : feedback.type === 'warning'
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                  : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
            }`}
          >
            {feedback.type === 'error' ? (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            ) : feedback.type === 'warning' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* Detailed Modal */}
      <PropisiStatusModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        status={status}
        isRefreshing={isRefreshing}
        syncingKey={syncingKey}
        onRefresh={handleRefresh}
        onSyncPropis={handleSyncPropis}
        onAcknowledgeNn={handleAcknowledgeNn}
        feedback={feedback}
      />
    </>
  );
}
