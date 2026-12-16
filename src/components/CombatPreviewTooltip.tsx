import React from 'react';
import { AlertTriangle, Crosshair } from 'lucide-react';
import type { CombatPreview } from '../game/types';

interface CombatPreviewTooltipProps {
  attackerName: string;
  defenderLabel: string;
  preview: CombatPreview;
}

const OUTCOME_LABELS: Record<CombatPreview['probableOutcome'], { text: string; color: string }> = {
  destroyed: { text: 'Уничтожение цели', color: 'text-[#22C55E]' },
  retreat: { text: 'Отступление цели', color: 'text-[#22C55E]' },
  hold: { text: 'Цель удержит позицию', color: 'text-[#F59E0B]' },
  atk_retreat: { text: 'Риск срыва/отхода атаки', color: 'text-[#EF4444]' },
};

const ACCURACY_LABELS: Record<CombatPreview['accuracy'], { text: string; color: string }> = {
  high: { text: 'Точность: высокая', color: 'text-[#22C55E]' },
  medium: { text: 'Точность: средняя', color: 'text-[#F59E0B]' },
  low: { text: 'Точность: низкая', color: 'text-[#EF4444]' },
};

export const CombatPreviewTooltip: React.FC<CombatPreviewTooltipProps> = ({
  attackerName,
  defenderLabel,
  preview,
}) => {
  const outMeta = OUTCOME_LABELS[preview.probableOutcome];
  const accMeta = ACCURACY_LABELS[preview.accuracy];

  return (
    <div className="pointer-events-none absolute bottom-4 right-4 z-30 w-80 max-w-[calc(100%-2rem)] bg-[#182028]/95 border border-[#2A3441] rounded-lg shadow-2xl p-3.5 space-y-2.5 text-xs">
      <div className="flex items-start justify-between gap-2 border-b border-[#2A3441] pb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[#E6EDF3] truncate">
            <Crosshair className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
            <span className="truncate">{attackerName} → {defenderLabel}</span>
          </div>
          <div className={`text-[10.5px] mt-0.5 ${accMeta.color}`}>
            {accMeta.text} {preview.detection === 1 ? '(неполная разведка)' : ''}
          </div>
        </div>
      </div>

      {!preview.canAttack ? (
        <div className="text-[#EF4444] font-medium text-[11px] flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{preview.reason ?? 'Атака невозможна'}</span>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <span className="text-[#8B98A8]">Прогноз исхода</span>
            <span className={`font-semibold ${outMeta.color}`}>{outMeta.text}</span>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono-tabular text-[11px]">
            <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
              <div className="text-[#8B98A8] text-[10px]">Потери цели</div>
              <div className="text-[#22C55E] font-semibold">
                ~{preview.defLossAvg}{' '}
                <span className="text-[#64748B] font-normal">
                  ({preview.defLossMin}–{preview.defLossMax})
                </span>
              </div>
            </div>
            <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
              <div className="text-[#8B98A8] text-[10px]">Наши потери</div>
              <div className="text-[#F87171] font-semibold">
                ~{preview.atkLossAvg}{' '}
                <span className="text-[#64748B] font-normal">
                  ({preview.atkLossMin}–{preview.atkLossMax})
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[10.5px]">
            <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
              <div className="text-[#64748B]">Стадий</div>
              <div className="text-[#E6EDF3] font-semibold">{preview.expectedStages}</div>
            </div>
            <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
              <div className="text-[#64748B]">ОД после</div>
              <div
                className={`font-semibold ${
                  preview.notEnoughAp ? 'text-[#EF4444]' : 'text-[#E6EDF3]'
                }`}
              >
                {preview.apAfterWin.toFixed(1)}
              </div>
            </div>
            <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
              <div className="text-[#64748B]">Прорыв</div>
              <div className="text-[#E08A3C] font-semibold">
                {preview.breakthroughChance !== null
                  ? `${Math.round(preview.breakthroughChance * 100)}%`
                  : preview.breakthroughLabel}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#8B98A8]">
            <span>Расход боеприпасов:</span>
            <span className="text-[#F87171]">−{preview.ammoCostEst.toFixed(1)} БП</span>
          </div>

          {preview.warnings.length > 0 && (
            <div className="border-t border-[#2A3441] pt-2 space-y-1">
              {preview.warnings.map((w, idx) => (
                <div key={idx} className="text-[10.5px] text-[#F59E0B] flex items-start gap-1.5">
                  <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="text-[10.5px] text-[#64748B] pt-1 border-t border-[#2A3441]/60">
            ПКМ по цели для атаки
          </div>
        </>
      )}
    </div>
  );
};
