import React from 'react';
import { Award, ShieldAlert, Swords, X } from 'lucide-react';
import { getFactionName } from '../game/constants';
import type { BanditGang, BattleReport } from '../game/types';

interface BattleReportModalProps {
  open: boolean;
  report: BattleReport | null;
  banditGangs?: BanditGang[];
  onClose: () => void;
}

const OUTCOME_TEXT: Record<BattleReport['outcome'], string> = {
  destroyed: 'Защитник уничтожен',
  routed: 'Защитник отброшен',
  held: 'Позиция удержана',
  atk_routed: 'Атакующий разбит',
  atk_withdrew: 'Атака прекращена (отход)',
};

export const BattleReportModal: React.FC<BattleReportModalProps> = ({
  open,
  report,
  banditGangs,
  onClose,
}) => {
  if (!open || !report) return null;

  const atkLost = Math.max(0, (report.atkStartSize ?? 0) - (report.atkEndSize ?? 0));
  const defLost = Math.max(0, (report.defStartSize ?? 0) - (report.defEndSize ?? 0));
  const stages = Array.isArray(report.stages) ? report.stages : [];
  const outcomeText = OUTCOME_TEXT[report.outcome] ?? 'Бой завершён';

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-[#182028] border border-[#2A3441] rounded-lg w-full max-w-4xl max-h-[86vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#141A21] border-b border-[#2A3441] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Swords className="w-4 h-4 text-[#E08A3C] shrink-0" />
            <h2 className="text-sm font-semibold text-[#E6EDF3] truncate">
              {report.isAmbush ? 'Засада! ' : ''}
              Боевой отчёт · Ход {report.turn} · Гекс [{report.x}, {report.y}]
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-[#8B98A8] hover:text-[#E6EDF3] hover:bg-[#1E2732] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary */}
        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-1">
              <div className="text-[10.5px] text-[#8B98A8]">
                Атакующий ({getFactionName(report.attackerOwner, banditGangs)})
              </div>
              <div className="font-semibold text-[#E6EDF3]">{report.attackerName}</div>
              <div className="font-mono-tabular">
                Состав: {report.atkStartSize} →{' '}
                <span className="text-[#F87171]">
                  {report.atkEndSize} (−{atkLost})
                </span>
              </div>
              <div className="font-mono-tabular text-[11px] text-[#8B98A8]">
                БП: −{report.atkAmmoSpent} · ОД осталось: {report.apLeft}
                {report.atkMoraleRecovered > 0 && (
                  <span className="text-[#22C55E]"> · +{report.atkMoraleRecovered} мораль</span>
                )}
              </div>
            </div>

            <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 flex flex-col justify-between">
              <div>
                <div className="text-[10.5px] text-[#8B98A8]">Итог сражения</div>
                <div
                  className={`text-sm font-semibold mt-0.5 ${
                    report.winner === 'attacker' ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                  }`}
                >
                  {outcomeText}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-2 text-[11px] font-mono-tabular">
                {report.breached && (
                  <span className="inline-flex items-center gap-1 text-[#E08A3C]">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Прорыв обороны
                  </span>
                )}
                {report.exploitGranted && (
                  <span className="inline-flex items-center gap-1 text-[#22C55E]">
                    <Award className="w-3.5 h-3.5" />
                    Эксплуатация (+2 ОД)
                  </span>
                )}
              </div>
            </div>

            <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-1">
              <div className="text-[10.5px] text-[#8B98A8]">
                Защитник ({getFactionName(report.defenderOwner, banditGangs)})
              </div>
              <div className="font-semibold text-[#E6EDF3]">{report.defenderName}</div>
              <div className="font-mono-tabular">
                Состав: {report.defStartSize} →{' '}
                <span className="text-[#22C55E]">
                  {report.defEndSize} (−{defLost})
                </span>
              </div>
              <div className="font-mono-tabular text-[11px] text-[#8B98A8]">
                БП: −{report.defAmmoSpent}
                {report.passLossTotal > 0 && ` · Потери десанта: −${report.passLossTotal}`}
              </div>
            </div>
          </div>

          {/* Post-battle Recovery Queue Info */}
          {(report.atkWoundedQueued > 0 ||
            report.defWoundedQueued > 0 ||
            report.winnerRepairQueued > 0 ||
            report.atkCrewQueued > 0 ||
            report.defCrewQueued > 0) && (
            <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2 text-[11px] font-mono-tabular text-[#8B98A8] flex flex-wrap gap-x-4 gap-y-1">
              <span className="text-[#E6EDF3] font-sans font-medium">Возврат через 3 хода:</span>
              {report.atkWoundedQueued > 0 && (
                <span>Раненые ат.: +{report.atkWoundedQueued}</span>
              )}
              {report.defWoundedQueued > 0 && (
                <span>Раненые защ.: +{report.defWoundedQueued}</span>
              )}
              {report.winnerRepairQueued > 0 && (
                <span>Ремонт победителя: +{report.winnerRepairQueued}</span>
              )}
              {report.atkCrewQueued > 0 && (
                <span>Экипажи ат.: +{report.atkCrewQueued}</span>
              )}
              {report.defCrewQueued > 0 && (
                <span>Экипажи защ.: +{report.defCrewQueued}</span>
              )}
            </div>
          )}

          {/* Stage Breakdown Table */}
          <div className="border border-[#2A3441] rounded overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                <tr>
                  <th className="text-left font-medium px-3 py-2">Стадия</th>
                  <th className="text-right font-medium px-2.5 py-2">ОД</th>
                  <th className="text-right font-medium px-2.5 py-2">Сила А / З</th>
                  <th className="text-center font-medium px-2.5 py-2">Прорыв</th>
                  <th className="text-right font-medium px-2.5 py-2">Потери А</th>
                  <th className="text-right font-medium px-2.5 py-2">Потери З</th>
                  <th className="text-right font-medium px-2.5 py-2">Мораль А/З</th>
                  <th className="text-left font-medium px-3 py-2">Событие</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A3441] font-mono-tabular">
                {stages.map((st) => (
                  <tr key={st.stage} className="hover:bg-[#1E2732]/50">
                    <td className="px-3 py-2 text-[#E6EDF3]">
                      #{st.stage} {(st.intensity ?? 1) < 1 ? `(${Math.round((st.intensity ?? 1) * 100)}%)` : ''}
                    </td>
                    <td className="px-2.5 py-2 text-right text-[#8B98A8]">
                      {Number(st.apBefore ?? 0).toFixed(1)}→{Number(st.apAfter ?? 0).toFixed(1)}
                    </td>
                    <td className="px-2.5 py-2 text-right text-[#CBD5E1]">
                      {Number(st.atkEff ?? 0).toFixed(1)} / {Number(st.defEff ?? 0).toFixed(1)}
                    </td>
                    <td className="px-2.5 py-2 text-center">
                      {st.breachedNow ? (
                        <span className="text-[#E08A3C] font-semibold">ПРОРЫВ!</span>
                      ) : st.breakthroughChance !== undefined ? (
                        <span className="text-[#8B98A8]">
                          {Math.round(st.breakthroughChance * 100)}%
                        </span>
                      ) : (
                        <span className="text-[#22C55E]">Пробит</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right text-[#F87171]">
                      −{Number(st.atkLoss ?? 0).toFixed(1)}
                    </td>
                    <td className="px-2.5 py-2 text-right text-[#22C55E]">
                      −{Number(st.defLoss ?? 0).toFixed(1)}
                      {(st.passLoss ?? 0) > 0 && (
                        <span className="text-[#8B98A8] ml-1">(Д −{Number(st.passLoss).toFixed(1)})</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right text-[#8B98A8]">
                      −{Number(st.atkMoraleDrop ?? 0).toFixed(1)} / −{Number(st.defMoraleDrop ?? 0).toFixed(1)}
                    </td>
                    <td className="px-3 py-2 font-sans text-[#E6EDF3]">
                      {st.ambush ? 'Засада! ' : ''}
                      {st.note ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
