import React, { useMemo, useState } from 'react';
import { Download, Trash2, X } from 'lucide-react';
import { getPhysicalResourceName } from '../game/constants';
import {
  STAGE_LABELS,
  WALLET_LABELS,
  buildDebugLogCsv,
  buildDebugLogJson,
  createEmptyDebugLog,
} from '../game/debugLog';
import type {
  DebugAnomalyCategory,
  DebugAnomalySeverity,
  DebugTurnLogEntry,
  GameAction,
  GameState,
  PhysicalResourceKey,
  WalletAudit,
} from '../game/types';

interface EconomyLogModalProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  onDispatch: (action: GameAction) => void;
}

type LogTab = 'wallets' | 'anomalies' | 'resources' | 'actions';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const fmtSigned = (n: number) => {
  const r = Number(n.toFixed(1));
  return `${r > 0 ? '+' : ''}${Number.isInteger(r) ? r : r.toFixed(1)}`;
};

const CATEGORY_LABELS: Record<DebugAnomalyCategory, string> = {
  money: 'Деньги',
  resources: 'Ресурсы и сеть',
  market: 'Рынок и налоги',
  labor: 'Труд и демография',
};

const driftStatus = (drift: number): { label: string; cls: string } => {
  const abs = Math.abs(drift);
  if (abs <= 0.5) return { label: 'Сошлось', cls: 'text-[#22C55E]' };
  if (abs <= 5) return { label: 'Внимание', cls: 'text-[#F59E0B]' };
  return { label: 'Критично', cls: 'text-[#EF4444]' };
};

const WalletCard: React.FC<{
  title: string;
  audit: WalletAudit | null;
  emptyText?: string;
}> = ({ title, audit, emptyText }) => {
  if (!audit) {
    return (
      <div className="bg-[#141A21] border border-[#2A3441] rounded p-3.5 flex flex-col justify-between gap-2">
        <div className="text-xs text-[#8B98A8]">{title}</div>
        <div className="font-mono-tabular text-lg font-semibold text-[#64748B]">—</div>
        <div className="text-[11px] text-[#8B98A8]">{emptyText ?? 'Не применяется'}</div>
      </div>
    );
  }
  const st = driftStatus(audit.drift);
  const delta = Number((audit.after - audit.before).toFixed(1));
  return (
    <div className="bg-[#141A21] border border-[#2A3441] rounded p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[#8B98A8]">{title}</span>
        <span className={`text-[11px] font-medium ${st.cls}`}>{st.label}</span>
      </div>
      <div className="font-mono-tabular text-base font-semibold text-[#E6EDF3]">
        {fmt(audit.before)} → {fmt(audit.after)} Кр
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] font-mono-tabular text-[#8B98A8]">
        <div>
          Приход: <span className="text-[#22C55E]">+{fmt(audit.inflows)}</span>
        </div>
        <div>
          Расход: <span className="text-[#F87171]">−{fmt(audit.outflows)}</span>
        </div>
        <div>
          Факт Δ: <span className="text-[#E6EDF3]">{fmtSigned(delta)}</span>
        </div>
        <div>
          Невязка:{' '}
          <span className={Math.abs(audit.drift) > 0.5 ? st.cls : 'text-[#22C55E]'}>
            {fmtSigned(audit.drift)}
          </span>
        </div>
      </div>
    </div>
  );
};

export const EconomyLogModal: React.FC<EconomyLogModalProps> = ({
  open,
  onClose,
  state,
  onDispatch,
}) => {
  const [tab, setTab] = useState<LogTab>('wallets');
  const [selectedTurn, setSelectedTurn] = useState<string>('all');
  const [selectedSubject, setSelectedSubject] = useState<string>('all');
  const [selectedEntryId, setSelectedEntryId] = useState<number | null>(null);
  const [severityFilter, setSeverityFilter] = useState<'all' | DebugAnomalySeverity>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | DebugAnomalyCategory>('all');
  const [search, setSearch] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const debugLog = state.debugLog ?? createEmptyDebugLog();
  const entries = debugLog.turnEntries;
  const actions = debugLog.actionEvents;

  const availableTurns = useMemo(() => {
    const s = new Set<number>();
    for (const e of entries) s.add(e.turn);
    for (const a of actions) s.add(a.turn);
    return Array.from(s).sort((a, b) => b - a);
  }, [entries, actions]);

  const subjectOptions = useMemo(() => {
    const factions = state.players.map((p, i) => ({
      value: `faction:${i}`,
      label: p.name,
    }));
    const neutralCitiesMap = new Map<string, string>();
    for (const c of state.cities) {
      if (c.owner === -1) neutralCitiesMap.set(c.id, c.name);
    }
    for (const e of entries) {
      if (e.kind === 'neutral_city' && e.cityId && e.cityName) {
        neutralCitiesMap.set(e.cityId, e.cityName);
      }
    }
    const neutralCities = Array.from(neutralCitiesMap.entries())
      .sort((a, b) => a[1].localeCompare(b[1], 'ru'))
      .map(([id, name]) => ({
        value: `neutral:${id}`,
        label: `Нейтрал: ${name}`,
      }));
    return { factions, neutralCities };
  }, [state.players, state.cities, entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...entries]
      .filter((e) => {
        if (selectedTurn !== 'all' && e.turn !== Number(selectedTurn)) return false;
        if (selectedSubject === 'all_neutrals' && e.kind !== 'neutral_city') return false;
        if (selectedSubject.startsWith('faction:')) {
          const f = Number(selectedSubject.slice(8));
          if (e.kind !== 'faction' || e.faction !== f) return false;
        }
        if (selectedSubject.startsWith('neutral:')) {
          const cid = selectedSubject.slice(8);
          if (e.kind !== 'neutral_city' || e.cityId !== cid) return false;
        }
        if (q) {
          const hitName = e.subjectName.toLowerCase().includes(q);
          const hitAnom = e.anomalies.some(
            (a) => a.title.toLowerCase().includes(q) || a.detail.toLowerCase().includes(q)
          );
          if (!hitName && !hitAnom) return false;
        }
        return true;
      })
      .sort((a, b) => b.turn - a.turn || b.id - a.id);
  }, [entries, selectedTurn, selectedSubject, search]);

  const activeEntry: DebugTurnLogEntry | null = useMemo(() => {
    if (selectedEntryId !== null) {
      const found = filteredEntries.find((e) => e.id === selectedEntryId);
      if (found) return found;
    }
    return filteredEntries[0] ?? null;
  }, [filteredEntries, selectedEntryId]);

  const filteredAnomalies = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: Array<{
      entry: DebugTurnLogEntry;
      anomaly: DebugTurnLogEntry['anomalies'][number];
    }> = [];
    for (const entry of filteredEntries) {
      for (const anomaly of entry.anomalies) {
        if (severityFilter !== 'all' && anomaly.severity !== severityFilter) continue;
        if (categoryFilter !== 'all' && anomaly.category !== categoryFilter) continue;
        if (q) {
          const hit =
            anomaly.title.toLowerCase().includes(q) ||
            anomaly.detail.toLowerCase().includes(q) ||
            entry.subjectName.toLowerCase().includes(q);
          if (!hit) continue;
        }
        list.push({ entry, anomaly });
      }
    }
    return list;
  }, [filteredEntries, severityFilter, categoryFilter, search]);

  const filteredActions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...actions]
      .filter((a) => {
        if (selectedTurn !== 'all' && a.turn !== Number(selectedTurn)) return false;
        if (selectedSubject === 'all_neutrals' || selectedSubject.startsWith('neutral:')) {
          return false;
        }
        if (selectedSubject.startsWith('faction:')) {
          const f = Number(selectedSubject.slice(8));
          if (a.faction !== f) return false;
        }
        if (q) {
          if (
            !a.summary.toLowerCase().includes(q) &&
            !a.factionName.toLowerCase().includes(q) &&
            !a.actionType.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => b.turn - a.turn || b.id - a.id);
  }, [actions, selectedTurn, selectedSubject, search]);

  if (!open) return null;

  const totalCritical = entries.reduce(
    (s, e) => s + e.anomalies.filter((a) => a.severity === 'critical').length,
    0
  );
  const totalAnomalies = entries.reduce((s, e) => s + e.anomalies.length, 0);

  const downloadFile = (content: string, mime: string, ext: 'json' | 'csv') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shadow-colony-ecolog-${state.planetName}-turn-${state.turn}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClear = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    setConfirmClear(false);
    setSelectedEntryId(null);
    onDispatch({ type: 'CLEAR_DEBUG_LOG' });
  };

  const resourceRows = activeEntry
    ? (Object.entries(activeEntry.resources) as Array<
        [PhysicalResourceKey, NonNullable<DebugTurnLogEntry['resources'][PhysicalResourceKey]>]
      >)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl max-h-[90vh] bg-[#182028] border border-[#2A3441] rounded-lg flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#2A3441] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF3]">
              Лог экономики и аудит кошельков
            </h2>
            <p className="text-xs text-[#8B98A8] mt-0.5 font-mono-tabular">
              Записей ходов: {entries.length} · Событий: {actions.length} · Аномалий: {totalAnomalies}
              {totalCritical > 0 ? ` (критич. ${totalCritical})` : ''}
              {debugLog.droppedTurns > 0 || debugLog.droppedEvents > 0
                ? ` · Срезано буфером: ${debugLog.droppedTurns} ход. / ${debugLog.droppedEvents} соб.`
                : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() =>
                downloadFile(buildDebugLogJson(state), 'application/json;charset=utf-8', 'json')
              }
              className="px-3 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-xs text-[#E6EDF3] flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Экспорт JSON</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadFile(buildDebugLogCsv(state), 'text/csv;charset=utf-8', 'csv')
              }
              className="px-3 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-xs text-[#E6EDF3] flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Экспорт CSV</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              className={`px-3 py-1.5 rounded border text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                confirmClear
                  ? 'border-[#EF4444] bg-[#EF4444]/15 text-[#EF4444] font-semibold'
                  : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3] hover:border-[#8B98A8]'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{confirmClear ? 'Точно очистить?' : 'Очистить'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть"
              className="p-1.5 rounded border border-[#2A3441] text-[#8B98A8] hover:text-[#E6EDF3] hover:border-[#8B98A8]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs & Filters */}
        <div className="px-5 py-2.5 border-b border-[#2A3441] bg-[#141A21] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#182028] border border-[#2A3441] rounded text-xs">
            {(
              [
                ['wallets', 'Аудит денег'],
                ['anomalies', `Аномалии (${filteredAnomalies.length})`],
                ['resources', 'Ресурсы и склады'],
                ['actions', `Действия (${filteredActions.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1 rounded whitespace-nowrap shrink-0 transition-colors ${
                  tab === id
                    ? 'bg-[#2A3441] text-[#E6EDF3] font-medium'
                    : 'text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs">
            <select
              value={selectedTurn}
              onChange={(e) => {
                setSelectedTurn(e.target.value);
                setSelectedEntryId(null);
              }}
              className="bg-[#182028] border border-[#2A3441] rounded px-2.5 py-1.5 text-xs text-[#E6EDF3]"
            >
              <option value="all">Все ходы</option>
              {availableTurns.map((t) => (
                <option key={t} value={String(t)}>
                  Ход {t}
                </option>
              ))}
            </select>

            <select
              value={selectedSubject}
              onChange={(e) => {
                setSelectedSubject(e.target.value);
                setSelectedEntryId(null);
              }}
              className="bg-[#182028] border border-[#2A3441] rounded px-2.5 py-1.5 text-xs text-[#E6EDF3] max-w-[220px]"
            >
              <option value="all">Все субъекты</option>
              {subjectOptions.factions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
              {subjectOptions.neutralCities.length > 0 && (
                <>
                  <option value="all_neutrals">Все нейтральные города</option>
                  {subjectOptions.neutralCities.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </>
              )}
            </select>

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск..."
              className="w-40 bg-[#182028] border border-[#2A3441] rounded px-2.5 py-1.5 text-xs text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#E08A3C]"
            />
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
          {entries.length === 0 && actions.length === 0 && (
            <div className="py-12 text-center space-y-2">
              <div className="text-sm font-medium text-[#E6EDF3]">
                Логирование активно, но записей пока нет
              </div>
              <p className="text-xs text-[#8B98A8] max-w-md mx-auto">
                Выполните действие с деньгами или ресурсами или нажмите «Конец хода», чтобы получить полный трёхкошельковый аудит для фракций, ИИ и каждого нейтрального города.
              </p>
            </div>
          )}

          {/* TAB 1: THREE-WALLET AUDIT */}
          {tab === 'wallets' && entries.length > 0 && (
            <div className="space-y-5">
              {/* History selector table */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#E6EDF3]">
                  Снимки ходов и нейтральных городов (выберите строку для детальной сверки)
                </h3>
                <div className="border border-[#2A3441] rounded overflow-x-auto max-h-56 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441] sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Ход</th>
                        <th className="text-left font-medium px-3 py-2">Субъект</th>
                        <th className="text-right font-medium px-2.5 py-2">Казна Δ / невяз.</th>
                        <th className="text-right font-medium px-2.5 py-2">Граждане Δ / невяз.</th>
                        <th className="text-right font-medium px-2.5 py-2">Пул Δ / невяз.</th>
                        <th className="text-right font-medium px-2.5 py-2">Внешн. + / −</th>
                        <th className="text-right font-medium px-3 py-2">Аномалии</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {filteredEntries.map((e) => {
                        const isSel = activeEntry?.id === e.id;
                        const crit = e.anomalies.filter((a) => a.severity === 'critical').length;
                        const tD = e.wallets.treasury
                          ? Number((e.wallets.treasury.after - e.wallets.treasury.before).toFixed(1))
                          : null;
                        const cD = Number((e.wallets.citizens.after - e.wallets.citizens.before).toFixed(1));
                        const pD = Number((e.wallets.privatePool.after - e.wallets.privatePool.before).toFixed(1));
                        return (
                          <tr
                            key={e.id}
                            onClick={() => setSelectedEntryId(e.id)}
                            className={`cursor-pointer transition-colors ${
                              isSel ? 'bg-[#E08A3C]/12' : 'hover:bg-[#1E2732]/60'
                            }`}
                          >
                            <td className="px-3 py-2 font-mono-tabular text-[#8B98A8] whitespace-nowrap">
                              {e.turn}
                            </td>
                            <td className="px-3 py-2 text-[#E6EDF3] whitespace-nowrap">
                              {e.subjectName}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                              {e.wallets.treasury ? (
                                <>
                                  <span className="text-[#E6EDF3]">{fmtSigned(tD ?? 0)}</span>
                                  <span
                                    className={`ml-1.5 text-[11px] ${driftStatus(e.wallets.treasury.drift).cls}`}
                                  >
                                    ({fmtSigned(e.wallets.treasury.drift)})
                                  </span>
                                </>
                              ) : (
                                <span className="text-[#64748B]">—</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                              <span className="text-[#E6EDF3]">{fmtSigned(cD)}</span>
                              <span
                                className={`ml-1.5 text-[11px] ${driftStatus(e.wallets.citizens.drift).cls}`}
                              >
                                ({fmtSigned(e.wallets.citizens.drift)})
                              </span>
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                              <span className="text-[#E6EDF3]">{fmtSigned(pD)}</span>
                              <span
                                className={`ml-1.5 text-[11px] ${driftStatus(e.wallets.privatePool.drift).cls}`}
                              >
                                ({fmtSigned(e.wallets.privatePool.drift)})
                              </span>
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-[#8B98A8] whitespace-nowrap">
                              +{fmt(e.externalIn)} / −{fmt(e.externalOut)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular whitespace-nowrap">
                              {e.anomalies.length === 0 ? (
                                <span className="text-[#22C55E]">0</span>
                              ) : (
                                <span className={crit > 0 ? 'text-[#EF4444]' : 'text-[#F59E0B]'}>
                                  {e.anomalies.length}
                                  {crit > 0 ? ` · крит. ${crit}` : ''}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {activeEntry && (
                <>
                  {/* 3 Separate Wallets */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <h3 className="font-semibold text-[#E6EDF3]">
                        Три кошелька · {activeEntry.subjectName} · Ход {activeEntry.turn}
                      </h3>
                      <div className="font-mono-tabular text-[#8B98A8]">
                        Внешний приход: +{fmt(activeEntry.externalIn)} Кр · Внешний сток: −{fmt(activeEntry.externalOut)} Кр · Общая сверка:{' '}
                        <span className={driftStatus(activeEntry.internalBalanceDrift).cls}>
                          {fmtSigned(activeEntry.internalBalanceDrift)} Кр
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <WalletCard
                        title="Кошелёк 1: Казна"
                        audit={activeEntry.wallets.treasury}
                        emptyText="У нейтрального города нет казны"
                      />
                      <WalletCard
                        title="Кошелёк 2: Наличные граждан"
                        audit={activeEntry.wallets.citizens}
                      />
                      <WalletCard
                        title="Кошелёк 3: Частный региональный пул"
                        audit={activeEntry.wallets.privatePool}
                      />
                    </div>
                  </div>

                  {/* Stage-by-stage drift */}
                  {activeEntry.stageDrifts.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-[#E6EDF3]">
                        Сверка невязки по этапам хода (показывает точный этап потери)
                      </h3>
                      <div className="border border-[#2A3441] rounded overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                            <tr>
                              <th className="text-left font-medium px-3 py-2">Этап</th>
                              <th className="text-right font-medium px-2.5 py-2">Казна Δ (невяз.)</th>
                              <th className="text-right font-medium px-2.5 py-2">Граждане Δ (невяз.)</th>
                              <th className="text-right font-medium px-3 py-2">Пул Δ (невяз.)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2A3441]">
                            {activeEntry.stageDrifts.map((st) => (
                              <tr key={st.stage} className="hover:bg-[#1E2732]/40">
                                <td className="px-3 py-2 text-[#E6EDF3] whitespace-nowrap">
                                  {st.label}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                                  {st.treasuryDelta !== null && st.treasuryDrift !== null ? (
                                    <>
                                      <span className="text-[#E6EDF3]">{fmtSigned(st.treasuryDelta)}</span>
                                      <span
                                        className={`ml-1.5 text-[11px] ${driftStatus(st.treasuryDrift).cls}`}
                                      >
                                        ({fmtSigned(st.treasuryDrift)})
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-[#64748B]">—</span>
                                  )}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                                  <span className="text-[#E6EDF3]">{fmtSigned(st.citizensDelta)}</span>
                                  <span
                                    className={`ml-1.5 text-[11px] ${driftStatus(st.citizensDrift).cls}`}
                                  >
                                    ({fmtSigned(st.citizensDrift)})
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-right font-mono-tabular whitespace-nowrap">
                                  <span className="text-[#E6EDF3]">{fmtSigned(st.poolDelta)}</span>
                                  <span
                                    className={`ml-1.5 text-[11px] ${driftStatus(st.poolDrift).cls}`}
                                  >
                                    ({fmtSigned(st.poolDrift)})
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Full Money Flow Ledger */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#E6EDF3]">
                      Все поступления и списания за ход ({activeEntry.flowLines.length})
                    </h3>
                    {activeEntry.flowLines.length === 0 ? (
                      <div className="text-xs text-[#8B98A8] py-3">
                        Движения кредитов на этом ходу не зафиксировано.
                      </div>
                    ) : (
                      <div className="border border-[#2A3441] rounded overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                            <tr>
                              <th className="text-left font-medium px-3 py-2">Статья</th>
                              <th className="text-left font-medium px-2.5 py-2">Маршрут</th>
                              <th className="text-left font-medium px-2.5 py-2">Этап</th>
                              <th className="text-right font-medium px-2.5 py-2">Сумма</th>
                              <th className="text-left font-medium px-3 py-2">Примечание</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2A3441]">
                            {activeEntry.flowLines.map((ln, idx) => (
                              <tr key={idx} className="hover:bg-[#1E2732]/40">
                                <td className="px-3 py-1.5 text-[#E6EDF3]">{ln.label}</td>
                                <td className="px-2.5 py-1.5 text-[#8B98A8] whitespace-nowrap">
                                  <span
                                    className={
                                      ln.to === 'external'
                                        ? 'text-[#EF4444]'
                                        : ln.from === 'external'
                                          ? 'text-[#E08A3C]'
                                          : 'text-[#8B98A8]'
                                    }
                                  >
                                    {WALLET_LABELS[ln.from]} → {WALLET_LABELS[ln.to]}
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 text-[#8B98A8] whitespace-nowrap">
                                  {STAGE_LABELS[ln.stage]}
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                                  {fmt(ln.amount)} Кр
                                </td>
                                <td className="px-3 py-1.5 text-[11px] text-[#8B98A8]">
                                  {ln.note ?? '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: ANOMALIES */}
          {tab === 'anomalies' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value as 'all' | DebugAnomalySeverity)}
                  className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 text-[#E6EDF3]"
                >
                  <option value="all">Любая важность</option>
                  <option value="critical">Только критично</option>
                  <option value="warn">Только внимание</option>
                </select>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as 'all' | DebugAnomalyCategory)}
                  className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 text-[#E6EDF3]"
                >
                  <option value="all">Все категории</option>
                  <option value="money">Деньги и утечки</option>
                  <option value="resources">Ресурсы и логистика</option>
                  <option value="market">Рынок и налоги</option>
                  <option value="labor">Труд и демография</option>
                </select>
              </div>

              {filteredAnomalies.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#8B98A8]">
                  По выбранным фильтрам аномалий не обнаружено.
                </div>
              ) : (
                <div className="border border-[#2A3441] rounded overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Ход</th>
                        <th className="text-left font-medium px-2.5 py-2">Субъект</th>
                        <th className="text-left font-medium px-2.5 py-2">Уровень</th>
                        <th className="text-left font-medium px-2.5 py-2">Категория</th>
                        <th className="text-left font-medium px-3 py-2">Проблема и детали</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {filteredAnomalies.map(({ entry, anomaly }) => (
                        <tr
                          key={anomaly.id}
                          onClick={() => {
                            setSelectedEntryId(entry.id);
                            setTab('wallets');
                          }}
                          className="cursor-pointer hover:bg-[#1E2732]/50"
                        >
                          <td className="px-3 py-2 font-mono-tabular text-[#8B98A8] whitespace-nowrap">
                            {entry.turn}
                          </td>
                          <td className="px-2.5 py-2 text-[#E6EDF3] whitespace-nowrap">
                            {entry.subjectName}
                          </td>
                          <td
                            className={`px-2.5 py-2 font-medium whitespace-nowrap ${
                              anomaly.severity === 'critical' ? 'text-[#EF4444]' : 'text-[#F59E0B]'
                            }`}
                          >
                            {anomaly.severity === 'critical' ? 'Критично' : 'Внимание'}
                          </td>
                          <td className="px-2.5 py-2 text-[#8B98A8] whitespace-nowrap">
                            {CATEGORY_LABELS[anomaly.category]}
                          </td>
                          <td className="px-3 py-2">
                            <div className="text-[#E6EDF3] font-medium">{anomaly.title}</div>
                            <div className="text-[11px] text-[#8B98A8] mt-0.5">
                              {anomaly.detail}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: RESOURCES & WAREHOUSES */}
          {tab === 'resources' && activeEntry && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-[#8B98A8]">Энергия (КПД)</div>
                  <div
                    className={`font-mono-tabular text-base font-semibold mt-0.5 ${
                      activeEntry.energyRatio < 0.9 ? 'text-[#EF4444]' : 'text-[#22C55E]'
                    }`}
                  >
                    {Math.round(activeEntry.energyRatio * 100)}%
                  </div>
                  <div className="text-[11px] text-[#8B98A8] font-mono-tabular">
                    гос {Math.round(activeEntry.pubEnergyRatio * 100)}% · частн {Math.round(activeEntry.privEnergyRatio * 100)}%
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-[#8B98A8]">Логистика</div>
                  <div className="font-mono-tabular text-base font-semibold text-[#E6EDF3] mt-0.5">
                    {activeEntry.lisUsed} / {activeEntry.lisGenerated}
                  </div>
                  <div className="text-[11px] text-[#8B98A8] font-mono-tabular">
                    узк. {activeEntry.bottleneckHexes} · без сети {activeEntry.disconnectedBuildings}
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-[#8B98A8]">Переполнение складов</div>
                  <div
                    className={`font-mono-tabular text-base font-semibold mt-0.5 ${
                      activeEntry.totalOverflowBlocked > 1 ? 'text-[#EF4444]' : 'text-[#E6EDF3]'
                    }`}
                  >
                    −{fmt(activeEntry.totalOverflowBlocked)} ед.
                  </div>
                  <div className="text-[11px] text-[#8B98A8] font-mono-tabular">
                    продано клиренсом: {fmt(activeEntry.totalOverflowSold)} ед.
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-[#8B98A8]">Застрявшие грузы</div>
                  <div className="font-mono-tabular text-base font-semibold text-[#E6EDF3] mt-0.5">
                    {activeEntry.stalledShipments}
                  </div>
                  <div className="text-[11px] text-[#8B98A8]">
                    {activeEntry.subjectName} · ход {activeEntry.turn}
                  </div>
                </div>
              </div>

              <div className="border border-[#2A3441] rounded overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Ресурс</th>
                      <th className="text-right font-medium px-2.5 py-2">Добыто (г/ч)</th>
                      <th className="text-right font-medium px-2.5 py-2">Потери лог.</th>
                      <th className="text-right font-medium px-2.5 py-2">Расход (г/ч)</th>
                      <th className="text-right font-medium px-2.5 py-2">Нетто</th>
                      <th className="text-right font-medium px-2.5 py-2">Склад (г/ч)</th>
                      <th className="text-right font-medium px-2.5 py-2">Блок / прод.</th>
                      <th className="text-right font-medium px-2.5 py-2">Дефицит</th>
                      <th className="text-right font-medium px-3 py-2">Запас, ходов</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2A3441]">
                    {resourceRows.map(([key, r]) => (
                      <tr key={key} className="hover:bg-[#1E2732]/40">
                        <td className="px-3 py-1.5 text-[#E6EDF3] whitespace-nowrap">
                          {getPhysicalResourceName(key)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#22C55E] whitespace-nowrap">
                          {fmt(r.pubProd)} / {fmt(r.privProd)}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-mono-tabular whitespace-nowrap ${
                            r.lostLogistics > 0 ? 'text-[#F59E0B]' : 'text-[#64748B]'
                          }`}
                        >
                          {r.lostLogistics > 0 ? `−${fmt(r.lostLogistics)}` : '0'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#F87171] whitespace-nowrap">
                          {fmt(r.pubCons)} / {fmt(r.privCons)}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-mono-tabular font-medium whitespace-nowrap ${
                            r.net > 0 ? 'text-[#22C55E]' : r.net < 0 ? 'text-[#EF4444]' : 'text-[#8B98A8]'
                          }`}
                        >
                          {fmtSigned(r.net)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                          {fmt(r.pubStock)} / {fmt(r.privStock)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#8B98A8] whitespace-nowrap">
                          <span className={r.overflowBlocked > 0 ? 'text-[#EF4444]' : ''}>
                            {fmt(r.overflowBlocked)}
                          </span>{' '}
                          / {fmt(r.overflowSold)}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-mono-tabular whitespace-nowrap ${
                            r.deficit > 0 ? 'text-[#EF4444]' : 'text-[#64748B]'
                          }`}
                        >
                          {r.deficit > 0 ? fmt(r.deficit) : '0'}
                        </td>
                        <td
                          className={`px-3 py-1.5 text-right font-mono-tabular whitespace-nowrap ${
                            r.turnsCover !== null && r.turnsCover < 3 && r.net < 0
                              ? 'text-[#EF4444]'
                              : r.turnsCover !== null && r.turnsCover > 25 && r.net > 2
                                ? 'text-[#F59E0B]'
                                : 'text-[#8B98A8]'
                          }`}
                        >
                          {r.turnsCover !== null ? fmt(r.turnsCover) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: ACTIONS & CITIES */}
          {tab === 'actions' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#E6EDF3]">
                  Денежно-ресурсные действия ({filteredActions.length})
                </h3>
                {filteredActions.length === 0 ? (
                  <div className="text-xs text-[#8B98A8] py-3">
                    Подходящих денежно-ресурсных операций пока нет.
                  </div>
                ) : (
                  <div className="border border-[#2A3441] rounded overflow-x-auto max-h-64 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441] sticky top-0">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">Ход</th>
                          <th className="text-left font-medium px-2.5 py-2">Фракция</th>
                          <th className="text-left font-medium px-2.5 py-2">Операция</th>
                          <th className="text-right font-medium px-2.5 py-2">Казна</th>
                          <th className="text-right font-medium px-2.5 py-2">Граждане</th>
                          <th className="text-right font-medium px-2.5 py-2">Пул</th>
                          <th className="text-right font-medium px-2.5 py-2">Невязка</th>
                          <th className="text-left font-medium px-3 py-2">Ресурсы</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2A3441]">
                        {filteredActions.map((ev) => {
                          const resList = Object.entries(ev.resourceDeltas)
                            .map(([k, v]) => `${getPhysicalResourceName(k as PhysicalResourceKey)} ${fmtSigned(v ?? 0)}`)
                            .join(', ');
                          return (
                            <tr key={ev.id} className="hover:bg-[#1E2732]/40">
                              <td className="px-3 py-1.5 font-mono-tabular text-[#8B98A8] whitespace-nowrap">
                                {ev.turn}
                              </td>
                              <td className="px-2.5 py-1.5 text-[#8B98A8] whitespace-nowrap">
                                {ev.factionName}
                              </td>
                              <td className="px-2.5 py-1.5 text-[#E6EDF3]">{ev.summary}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                                {ev.treasuryDelta !== 0 ? fmtSigned(ev.treasuryDelta) : '0'}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                                {ev.citizensDelta !== 0 ? fmtSigned(ev.citizensDelta) : '0'}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                                {ev.poolDelta !== 0 ? fmtSigned(ev.poolDelta) : '0'}
                              </td>
                              <td
                                className={`px-2.5 py-1.5 text-right font-mono-tabular whitespace-nowrap ${
                                  ev.hasLeak ? 'text-[#EF4444] font-medium' : 'text-[#22C55E]'
                                }`}
                              >
                                {fmtSigned(ev.untracedDelta)}
                              </td>
                              <td className="px-3 py-1.5 text-[11px] font-mono-tabular text-[#8B98A8]">
                                {resList || '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {activeEntry && activeEntry.cities.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#E6EDF3]">
                    Города · {activeEntry.subjectName} · Ход {activeEntry.turn}
                  </h3>
                  <div className="border border-[#2A3441] rounded overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">Город</th>
                          <th className="text-right font-medium px-2.5 py-2">Насел. / Жильё</th>
                          <th className="text-right font-medium px-2.5 py-2">УЖ</th>
                          <th className="text-right font-medium px-2.5 py-2">Рожд. / Смерт.</th>
                          <th className="text-right font-medium px-2.5 py-2">Безраб. / Вакан.</th>
                          <th className="text-right font-medium px-2.5 py-2">Гражд. / Пул</th>
                          <th className="text-left font-medium px-3 py-2">Проблемы</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2A3441]">
                        {activeEntry.cities.map((c) => (
                          <tr key={c.cityId} className="hover:bg-[#1E2732]/40">
                            <td className="px-3 py-1.5 text-[#E6EDF3] whitespace-nowrap">
                              {c.cityName}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                              {c.pop} / {c.housingCap || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#8B98A8]">
                              {c.qol}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono-tabular whitespace-nowrap">
                              <span className="text-[#22C55E]">+{c.births}</span> /{' '}
                              <span className="text-[#F87171]">−{c.deaths}</span>
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#8B98A8] whitespace-nowrap">
                              {c.unemployed} / {c.openJobs}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                              {fmt(c.citizenCredits)} / {fmt(c.regionalPool)}
                            </td>
                            <td className="px-3 py-1.5 text-[11px] text-[#F59E0B]">
                              {c.issues.length > 0 ? c.issues.join(' · ') : <span className="text-[#22C55E]">норма</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
