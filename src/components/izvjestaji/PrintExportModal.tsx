'use client';

import React, { useEffect, useMemo } from 'react';
import {
  X,
  Printer,
  FileSpreadsheet,
  ChevronUp,
  ChevronDown,
  Plus,
  RotateCcw,
  Check,
  SlidersHorizontal,
  FileText,
  ArrowUpDown,
} from 'lucide-react';
import type { EnrichedPredmet } from '@/lib/predmet-meta';
import {
  REPORT_EXPORT_COLUMNS,
  REPORT_EXPORT_COLUMNS_MAP,
  REPORT_EXPORT_PRESETS,
  sortPredmetiForExport,
  getPredmetExportCellText,
  type PrintExportConfig,
  type ReportExportColumnId,
  type ReportSortOption,
} from '@/lib/report-utils';

interface PrintablePredmetiDocumentProps {
  predmeti: EnrichedPredmet[];
  config: PrintExportConfig;
  title: string;
  subtitle: string;
  generatedAtLabel: string;
  isPreview?: boolean;
}

export function PrintablePredmetiDocument({
  predmeti,
  config,
  title,
  subtitle,
  generatedAtLabel,
  isPreview = false,
}: PrintablePredmetiDocumentProps) {
  const sortedPredmeti = useMemo(
    () => sortPredmetiForExport(predmeti, config.sortBy),
    [predmeti, config.sortBy]
  );

  const activeColumns = useMemo(
    () =>
      config.columns
        .map((id) => REPORT_EXPORT_COLUMNS_MAP.get(id))
        .filter((meta): meta is NonNullable<typeof meta> => Boolean(meta)),
    [config.columns]
  );

  const isCompact = config.fontSize === 'compact';
  const cellPad = isCompact ? 'py-1.5 px-2' : 'py-2 px-2.5';
  const cellFont = isCompact ? 'text-[11px] leading-snug' : 'text-xs leading-normal';
  const headerFont = isCompact ? 'text-[10px]' : 'text-[11px]';

  const dateOnlyStr = generatedAtLabel.split(' u ')[0] || generatedAtLabel;

  return (
    <div
      className={`bg-white text-slate-900 ${
        isPreview ? 'p-6 sm:p-8' : 'p-0'
      } font-sans`}
    >
      {/* Zaglavlje dokumenta */}
      {config.showOfficialHeader ? (
        <div className="text-center border-b border-slate-300 pb-4 mb-4">
          <p className="text-[11px] font-semibold tracking-widest uppercase text-slate-600">
            Republika Hrvatska • Ministarstvo
          </p>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 mt-1 font-serif">
            {title}
          </h1>
          {config.showSubtitle && (
            <p className="text-[11px] text-slate-600 mt-1.5">
              {subtitle ? `${subtitle} • ` : ''}
              Ukupno predmeta: <strong className="text-slate-900">{sortedPredmeti.length}</strong> •
              Datum ispisa: {generatedAtLabel}
            </p>
          )}
        </div>
      ) : (
        <div className="border-b border-slate-300 pb-3 mb-4">
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            {title}
          </h1>
          {config.showSubtitle && (
            <p className="text-[11px] text-slate-600 mt-1">
              {subtitle ? `${subtitle} • ` : ''}
              Ukupno predmeta: <strong className="text-slate-900">{sortedPredmeti.length}</strong> •
              Datum ispisa: {generatedAtLabel}
            </p>
          )}
        </div>
      )}

      {/* Glavna tablica predmeta */}
      {sortedPredmeti.length > 0 ? (
        <table className="w-full border-collapse border border-slate-300">
          <thead>
            <tr className="bg-slate-100 text-slate-800">
              {activeColumns.map((col) => {
                const alignClass =
                  col.align === 'center'
                    ? 'text-center'
                    : col.align === 'right'
                    ? 'text-right'
                    : 'text-left';
                const widthClass = col.id === 'rbr' ? 'w-11' : '';
                return (
                  <th
                    key={col.id}
                    className={`border border-slate-300 ${cellPad} ${headerFont} font-bold uppercase tracking-wider ${alignClass} ${widthClass}`}
                  >
                    {col.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sortedPredmeti.map((p, rowIdx) => (
              <tr key={p.id} className="even:bg-slate-50/60">
                {activeColumns.map((col) => {
                  const value = getPredmetExportCellText(p, col.id, rowIdx);
                  const alignClass =
                    col.align === 'center'
                      ? 'text-center'
                      : col.align === 'right'
                      ? 'text-right'
                      : 'text-left';

                  let specificClass = 'text-slate-800';
                  if (col.id === 'rbr') {
                    specificClass = 'w-11 tabular-nums text-slate-600';
                  } else if (col.id === 'stranka') {
                    specificClass = 'font-medium text-slate-900';
                  } else if (col.id === 'klasa' || col.id === 'urbroj') {
                    specificClass = 'font-mono font-semibold whitespace-nowrap text-slate-900';
                  } else if (col.isDate) {
                    specificClass = 'whitespace-nowrap tabular-nums text-slate-800';
                  } else if (col.id === 'trajanje') {
                    specificClass = 'whitespace-nowrap tabular-nums text-slate-800';
                  }

                  return (
                    <td
                      key={col.id}
                      className={`border border-slate-300 ${cellPad} ${cellFont} align-top ${alignClass} ${specificClass}`}
                    >
                      {value}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="border border-dashed border-slate-300 rounded-lg py-10 text-center text-xs text-slate-500">
          Nema izdvojenih predmeta za prikaz prema trenutačno odabranim filtrima.
        </div>
      )}

      {/* Podnožje sa zbrojem */}
      <div className="mt-3 flex items-center justify-between text-[11px] text-slate-600">
        <span>
          Ukupno izdvojenih predmeta: <strong className="text-slate-900">{sortedPredmeti.length}</strong>
        </span>
        {!config.showSubtitle && <span>Datum ispisa: {generatedAtLabel}</span>}
      </div>

      {/* Opcionalni potpisni blok */}
      {config.showSignatureBlock && (
        <div className="mt-12 pt-4 flex justify-between items-end text-xs text-slate-800 break-inside-avoid">
          <div>
            <p>U Zagrebu, {dateOnlyStr}</p>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Služba za drugostupanjski upravni postupak
            </p>
          </div>
          <div className="text-center">
            <div className="w-48 border-b border-slate-900 mb-1" />
            <p className="font-semibold">Viši upravni savjetnik</p>
          </div>
        </div>
      )}
    </div>
  );
}

interface PrintExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  predmeti: EnrichedPredmet[];
  config: PrintExportConfig;
  onChangeConfig: (next: PrintExportConfig) => void;
  title: string;
  isCustomTitle: boolean;
  onChangeTitle: (nextTitle: string) => void;
  onResetTitle: () => void;
  subtitle: string;
  generatedAtLabel: string;
  onTriggerCustomPrint: () => void;
  onTriggerExcelExport: () => void;
  onTriggerFullReportPrint: () => void;
}

export default function PrintExportModal({
  isOpen,
  onClose,
  predmeti,
  config,
  onChangeConfig,
  title,
  isCustomTitle,
  onChangeTitle,
  onResetTitle,
  subtitle,
  generatedAtLabel,
  onTriggerCustomPrint,
  onTriggerExcelExport,
  onTriggerFullReportPrint,
}: PrintExportModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeSet = new Set(config.columns);
  const availableExtraColumns = REPORT_EXPORT_COLUMNS.filter((c) => !activeSet.has(c.id));

  const moveColumn = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= config.columns.length) return;
    const nextCols = [...config.columns];
    const [moved] = nextCols.splice(index, 1);
    nextCols.splice(targetIdx, 0, moved);
    onChangeConfig({ ...config, columns: nextCols });
  };

  const removeColumn = (colId: ReportExportColumnId) => {
    if (config.columns.length <= 1) return;
    onChangeConfig({
      ...config,
      columns: config.columns.filter((c) => c !== colId),
    });
  };

  const addColumn = (colId: ReportExportColumnId) => {
    if (activeSet.has(colId)) return;
    onChangeConfig({
      ...config,
      columns: [...config.columns, colId],
    });
  };

  const applyPreset = (preset: (typeof REPORT_EXPORT_PRESETS)[number]) => {
    onChangeConfig({
      ...config,
      columns: [...preset.columns],
      orientation: preset.orientation,
    });
  };

  const isPresetActive = (presetCols: ReportExportColumnId[]) =>
    presetCols.length === config.columns.length &&
    presetCols.every((c, i) => config.columns[i] === c);

  return (
    <div
      className="fixed inset-0 z-50 print:hidden flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Prilagodi ispis i Excel izvoz"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-6xl h-[92vh] flex flex-col overflow-hidden">
        {/* Gornja traka modala */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-slate-50/70 dark:bg-slate-900">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                Prilagodba ispisa i Excel izvoza
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Odaberite stupce, redoslijed i sortiranje • Trenutačno izdvojeno: {predmeti.length}{' '}
                predmeta
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Zatvori"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Središnji sadržaj: Lijeve postavke + Desni live A4 pregled */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Lijeva kontrolna ploča */}
          <aside className="w-full lg:w-[370px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 overflow-y-auto p-4 sm:p-5 space-y-5 bg-white dark:bg-slate-900">
            {/* 1. Brzi predlošci */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Brzi predlošci
              </h3>
              <div className="grid grid-cols-1 gap-1.5">
                {REPORT_EXPORT_PRESETS.map((preset) => {
                  const active = isPresetActive(preset.columns);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`text-left px-3 py-2 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-2 ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 dark:border-blue-700 text-blue-900 dark:text-blue-200'
                          : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold">{preset.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {preset.description}
                        </div>
                      </div>
                      {active && <Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Odabrani stupci i redoslijed */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Odabrani stupci ({config.columns.length})
                </h3>
                <span className="text-[11px] text-slate-400">Redoslijed u tablici</span>
              </div>

              <div className="space-y-1.5">
                {config.columns.map((colId, idx) => {
                  const meta = REPORT_EXPORT_COLUMNS_MAP.get(colId);
                  if (!meta) return null;
                  return (
                    <div
                      key={colId}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-bold text-[10px] flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {meta.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveColumn(idx, -1)}
                          disabled={idx === 0}
                          title="Pomakni gore / lijevo"
                          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer disabled:cursor-default"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveColumn(idx, 1)}
                          disabled={idx === config.columns.length - 1}
                          title="Pomakni dolje / desno"
                          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer disabled:cursor-default"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeColumn(colId)}
                          disabled={config.columns.length <= 1}
                          title={
                            config.columns.length <= 1
                              ? 'Najmanje jedan stupac mora ostati odabran'
                              : 'Ukloni stupac'
                          }
                          className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-30 cursor-pointer disabled:cursor-default"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {availableExtraColumns.length > 0 && (
                <div className="mt-3">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                    Dodaj dodatne stupce:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {availableExtraColumns.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => addColumn(col.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        {col.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 3. Sortiranje */}
            <div>
              <label
                htmlFor="print-export-sort"
                className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                Sortiranje popisa
              </label>
              <select
                id="print-export-sort"
                value={config.sortBy}
                onChange={(e) =>
                  onChangeConfig({ ...config, sortBy: e.target.value as ReportSortOption })
                }
                className="w-full text-xs font-medium px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="zaprimanje-desc">Datum zaprimanja (najnovije prvo)</option>
                <option value="zaprimanje-asc">Datum zaprimanja (najstarije prvo)</option>
                <option value="stranka-asc">Naziv stranke / žalitelja (A–Ž)</option>
                <option value="klasa-asc">Klasa predmeta (uzlazno)</option>
                <option value="klasa-desc">Klasa predmeta (silazno)</option>
              </select>
            </div>

            {/* 4. Naslov dokumenta */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="print-export-title"
                  className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  Naslov dokumenta
                </label>
                {isCustomTitle && (
                  <button
                    type="button"
                    onClick={onResetTitle}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Vrati zadani
                  </button>
                )}
              </div>
              <input
                id="print-export-title"
                type="text"
                value={title}
                onChange={(e) => onChangeTitle(e.target.value)}
                className="w-full text-xs font-medium px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            {/* 5. Opcije ispisa */}
            <div className="space-y-3 pt-1 border-t border-slate-100 dark:border-slate-800">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 pt-1">
                Opcije ispisa (PDF / Papir)
              </h3>

              <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.showOfficialHeader}
                    onChange={(e) =>
                      onChangeConfig({ ...config, showOfficialHeader: e.target.checked })
                    }
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Službeno zaglavlje (Republika Hrvatska)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.showSubtitle}
                    onChange={(e) =>
                      onChangeConfig({ ...config, showSubtitle: e.target.checked })
                    }
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Podnaslov s filtrima i brojem predmeta</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.showSignatureBlock}
                    onChange={(e) =>
                      onChangeConfig({ ...config, showSignatureBlock: e.target.checked })
                    }
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Potpisni blok na dnu stranice</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Orijentacija
                  </span>
                  <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onChangeConfig({ ...config, orientation: 'portrait' })}
                      className={`py-1 px-2 rounded-md font-semibold transition-all cursor-pointer ${
                        config.orientation === 'portrait'
                          ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Uspravno
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeConfig({ ...config, orientation: 'landscape' })}
                      className={`py-1 px-2 rounded-md font-semibold transition-all cursor-pointer ${
                        config.orientation === 'landscape'
                          ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Vodoravno
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Veličina teksta
                  </span>
                  <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onChangeConfig({ ...config, fontSize: 'normal' })}
                      className={`py-1 px-2 rounded-md font-semibold transition-all cursor-pointer ${
                        config.fontSize === 'normal'
                          ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Standardno
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeConfig({ ...config, fontSize: 'compact' })}
                      className={`py-1 px-2 rounded-md font-semibold transition-all cursor-pointer ${
                        config.fontSize === 'compact'
                          ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Kompaktno
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </aside>

          {/* Desna zona: Live A4 pregled papira */}
          <div className="flex-1 min-w-0 bg-slate-200/80 dark:bg-slate-950 overflow-auto p-4 sm:p-6">
            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-3 max-w-5xl mx-auto">
              <span className="font-semibold">
                Pregled dokumenta za ispis ({config.orientation === 'portrait' ? 'A4 Uspravno' : 'A4 Vodoravno'})
              </span>
              <span>Isti raspored stupaca koristi se i za Excel (.xlsx)</span>
            </div>

            <div
              className={`mx-auto bg-white shadow-xl border border-slate-300 rounded-sm overflow-x-auto transition-all ${
                config.orientation === 'landscape' ? 'max-w-[1040px]' : 'max-w-[760px]'
              }`}
            >
              <PrintablePredmetiDocument
                predmeti={predmeti}
                config={config}
                title={title}
                subtitle={subtitle}
                generatedAtLabel={generatedAtLabel}
                isPreview
              />
            </div>
          </div>
        </div>

        {/* Donja akcijska traka */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onTriggerFullReportPrint}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Ispiši cjelovito izvješće (KPI + grafovi)
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onTriggerExcelExport}
              disabled={predmeti.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Preuzmi Excel (.xlsx)
            </button>

            <button
              type="button"
              onClick={onTriggerCustomPrint}
              disabled={predmeti.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Ispiši / Spremi PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
