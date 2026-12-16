import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Wrench, X } from 'lucide-react';
import {
  INFANTRY_ARMOR_TIERS,
  INFANTRY_WEAPON_TIERS,
  UNIT_CHASSIS_LIST,
  UNIT_DEFS,
  VEHICLE_ARMOR_TIERS,
  VEHICLE_MOBILITY_TIERS,
  VEHICLE_WEAPON_TIERS,
} from '../game/constants';
import {
  buildModelStats,
  getAllFactionModels,
  getModelFullCost,
  isInfantryChassis,
} from '../game/design';
import type { GameAction, GameState, UnitModel, UnitType } from '../game/types';
import { CostLabel } from './CostLabel';

interface ModelDesignPanelProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  viewerFaction: number;
  canAct: boolean;
  onDispatch: (action: GameAction) => void;
}

export const ModelDesignPanel: React.FC<ModelDesignPanelProps> = ({
  open,
  onClose,
  state,
  viewerFaction,
  canAct,
  onDispatch,
}) => {
  const factionModels = useMemo(
    () => getAllFactionModels(state, viewerFaction),
    [state, viewerFaction]
  );

  const [mode, setMode] = useState<'new' | 'redesign'>('redesign');
  const [selectedModelId, setSelectedModelId] = useState<string>('');
  const [chassis, setChassis] = useState<UnitType>('inf');
  const [name, setName] = useState<string>('');
  const [weaponTier, setWeaponTier] = useState<number>(1);
  const [armorTier, setArmorTier] = useState<number>(1);
  const [mobilityTier, setMobilityTier] = useState<number>(1);

  const selectedModel: UnitModel | null = useMemo(
    () => factionModels.find((m) => m.id === selectedModelId) ?? factionModels[0] ?? null,
    [factionModels, selectedModelId]
  );

  useEffect(() => {
    if (!open) return;
    if (factionModels.length > 0 && !factionModels.some((m) => m.id === selectedModelId)) {
      const first = factionModels[0];
      setSelectedModelId(first.id);
      setMode('redesign');
      setChassis(first.chassis);
      setWeaponTier(first.weaponTier);
      setArmorTier(first.armorTier);
      setMobilityTier(first.mobilityTier);
      const base = first.name.replace(/\s+Mk\.\d+$/, '');
      setName(`${base} Mk.${first.designVersion + 1}`);
    }
  }, [open, factionModels, selectedModelId]);

  if (!open) return null;

  const activeChassis = mode === 'redesign' && selectedModel ? selectedModel.chassis : chassis;
  const isInf = isInfantryChassis(activeChassis);

  const selectExisting = (m: UnitModel) => {
    setMode('redesign');
    setSelectedModelId(m.id);
    setChassis(m.chassis);
    setWeaponTier(m.weaponTier);
    setArmorTier(m.armorTier);
    setMobilityTier(m.mobilityTier);
    const lineageModels = factionModels.filter((lm) => lm.lineageId === m.lineageId);
    const maxVer = lineageModels.reduce((mx, lm) => Math.max(mx, lm.designVersion), m.designVersion);
    const base = m.name.replace(/\s+Mk\.\d+$/, '');
    setName(`${base} Mk.${maxVer + 1}`);
  };

  const startNewDesign = () => {
    setMode('new');
    setChassis('inf');
    setWeaponTier(1);
    setArmorTier(1);
    setMobilityTier(1);
    setName('');
  };

  const handleChassisChange = (nextChassis: UnitType) => {
    setChassis(nextChassis);
    if (isInfantryChassis(nextChassis)) {
      setWeaponTier((w) => Math.max(0, Math.min(4, w)));
      setArmorTier((a) => Math.max(0, Math.min(4, a)));
      setMobilityTier(1);
    } else {
      setWeaponTier((w) => Math.max(1, Math.min(5, w)));
      setArmorTier((a) => Math.max(1, Math.min(5, a)));
      setMobilityTier((m) => Math.max(1, Math.min(3, m)));
    }
  };

  const lineageStats =
    mode === 'redesign' && selectedModel
      ? (() => {
          const sameLine = factionModels.filter((m) => m.lineageId === selectedModel.lineageId);
          const maxVer = sameLine.reduce((mx, m) => Math.max(mx, m.designVersion), selectedModel.designVersion);
          const maxXp = sameLine.reduce((mx, m) => Math.max(mx, m.fieldXp), selectedModel.fieldXp);
          return {
            version: maxVer + 1,
            fieldXp: maxXp,
            roll: Math.min(1.1, 0.9 + 0.2 * (0.5 + maxXp / 200)),
          };
        })()
      : { version: 1, fieldXp: 0, roll: 1.0 };

  const previewModel = buildModelStats({
    id: 'preview',
    lineageId: 'preview',
    faction: viewerFaction,
    chassis: activeChassis,
    name: name.trim() || undefined,
    weaponTier,
    armorTier,
    mobilityTier,
    designRoll: lineageStats.roll,
    fieldXp: lineageStats.fieldXp,
    designVersion: lineageStats.version,
  });

  const fullCost = getModelFullCost(previewModel);
  const stockpile = state.stockpiles[viewerFaction];

  const handleSubmit = () => {
    if (!canAct) return;
    if (mode === 'redesign' && selectedModel) {
      onDispatch({
        type: 'REDESIGN_MODEL',
        modelId: selectedModel.id,
        name: name.trim() || undefined,
        weaponTier,
        armorTier,
        mobilityTier,
      });
    } else {
      onDispatch({
        type: 'DESIGN_MODEL',
        chassis,
        name: name.trim() || undefined,
        weaponTier,
        armorTier,
        mobilityTier,
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-[#182028] border border-[#2A3441] rounded-lg w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#141A21] border-b border-[#2A3441] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Wrench className="w-4 h-4 text-[#E08A3C]" />
            <h2 className="text-sm font-semibold text-[#E6EDF3]">
              Конструкторское бюро: модели и модификации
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

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* Left Model List */}
          <div className="w-full md:w-72 shrink-0 border-b md:border-b-0 md:border-r border-[#2A3441] bg-[#141A21]/60 flex flex-col max-h-56 md:max-h-none">
            <div className="p-3 border-b border-[#2A3441]">
              <button
                type="button"
                onClick={startNewDesign}
                className={`w-full py-1.5 px-3 rounded text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors ${
                  mode === 'new'
                    ? 'bg-[#E08A3C] text-[#0F1419] border-[#E08A3C]'
                    : 'bg-[#182028] text-[#E08A3C] border-[#2A3441] hover:border-[#E08A3C]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Новый проект (случ. бросок)</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[#2A3441]/60">
              {factionModels.map((m) => {
                const active = mode === 'redesign' && selectedModel?.id === m.id;
                const activeUnits = state.units.filter(
                  (u) => u.owner === viewerFaction && u.modelId === m.id
                ).length;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => selectExisting(m)}
                    className={`w-full px-3.5 py-2.5 text-left transition-colors ${
                      active ? 'bg-[#1E2732]' : 'hover:bg-[#1A222B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono-tabular text-[10px] font-bold px-1 py-0.5 rounded bg-[#0F1419] border border-[#2A3441] text-[#E08A3C]">
                          {UNIT_DEFS[m.chassis].short}
                        </span>
                        <span className="text-xs font-medium text-[#E6EDF3] truncate">
                          {m.name}
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                        Mk.{m.designVersion}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10.5px] font-mono-tabular text-[#64748B]">
                      <span>
                        ×{m.designRoll.toFixed(2)} · XP {m.fieldXp}
                      </span>
                      {activeUnits > 0 && (
                        <span className="text-[#22C55E]">{activeUnits} в строю</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Editor & Live Stats */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF3]">
                  {mode === 'redesign' && selectedModel
                    ? `Модернизация: ${selectedModel.name} → Mk.${lineageStats.version}`
                    : 'Разработка новой модели'}
                </h3>
                <p className="text-xs text-[#8B98A8] mt-0.5">
                  {mode === 'redesign'
                    ? `Боевой опыт линии (${lineageStats.fieldXp} XP) повышает коэффициент качества (×${lineageStats.roll.toFixed(2)}) и удешевляет выпуск.`
                    : 'Новый проект получает случайный конструкторский коэффициент от ×0.90 до ×1.10.'}
                </p>
              </div>
            </div>

            {/* Chassis Selector (new project only) */}
            {mode === 'new' && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[#8B98A8]">Шасси</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {UNIT_CHASSIS_LIST.map((c) => {
                    const def = UNIT_DEFS[c];
                    const active = chassis === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => handleChassisChange(c)}
                        className={`px-2.5 py-2 rounded border text-left transition-colors ${
                          active
                            ? 'border-[#E08A3C] bg-[#E08A3C]/15 text-[#E6EDF3]'
                            : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                        }`}
                      >
                        <div className="text-xs font-semibold flex items-center justify-between">
                          <span className="truncate">{def.name}</span>
                          <span className="font-mono-tabular text-[10px] text-[#E08A3C] ml-1">
                            {def.short}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Name Input */}
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#8B98A8]" htmlFor="model-name-input">
                Название модели
              </label>
              <input
                id="model-name-input"
                type="text"
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`${UNIT_DEFS[activeChassis].name}${lineageStats.version > 1 ? ` Mk.${lineageStats.version}` : ''}`}
                className="w-full px-3 py-1.5 rounded border border-[#2A3441] bg-[#141A21] text-xs text-[#E6EDF3] focus:outline-none focus:border-[#E08A3C]"
              />
            </div>

            {/* Component Selectors */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Weapon Tier */}
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[#8B98A8]">Вооружение</div>
                <div className="space-y-1">
                  {(isInf ? INFANTRY_WEAPON_TIERS : VEHICLE_WEAPON_TIERS).map((w) => {
                    const active = weaponTier === w.tier;
                    return (
                      <button
                        key={w.tier}
                        type="button"
                        onClick={() => setWeaponTier(w.tier)}
                        className={`w-full px-3 py-1.5 rounded border text-left transition-colors ${
                          active
                            ? 'border-[#E08A3C] bg-[#E08A3C]/15'
                            : 'border-[#2A3441] bg-[#141A21] hover:border-[#3E4C5E]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[#E6EDF3]">
                            T{w.tier}: {w.name}
                          </span>
                          <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                            Пх {w.softAtk} · Тх {w.hardAtk} · Прб {w.penetration}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Armor Tier */}
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[#8B98A8]">Броня / Защита</div>
                <div className="space-y-1">
                  {(isInf ? INFANTRY_ARMOR_TIERS : VEHICLE_ARMOR_TIERS).map((a) => {
                    const active = armorTier === a.tier;
                    return (
                      <button
                        key={a.tier}
                        type="button"
                        onClick={() => setArmorTier(a.tier)}
                        className={`w-full px-3 py-1.5 rounded border text-left transition-colors ${
                          active
                            ? 'border-[#E08A3C] bg-[#E08A3C]/15'
                            : 'border-[#2A3441] bg-[#141A21] hover:border-[#3E4C5E]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[#E6EDF3]">
                            T{a.tier}: {a.name}
                          </span>
                          <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                            {'softArmor' in a
                              ? `Личн ${Math.round(a.softArmor * 100)}% · +Зщ ${a.softDefBonus}`
                              : `Брн ${a.armor} · +Тх ${a.hardDefBonus}`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Mobility Tier (Vehicles only) */}
            {!isInf && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[#8B98A8]">Силовая установка / Ход</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {VEHICLE_MOBILITY_TIERS.map((m) => {
                    const active = mobilityTier === m.tier;
                    return (
                      <button
                        key={m.tier}
                        type="button"
                        onClick={() => setMobilityTier(m.tier)}
                        className={`px-3 py-2 rounded border text-left transition-colors ${
                          active
                            ? 'border-[#E08A3C] bg-[#E08A3C]/15'
                            : 'border-[#2A3441] bg-[#141A21] hover:border-[#3E4C5E]'
                        }`}
                      >
                        <div className="text-xs font-medium text-[#E6EDF3]">
                          T{m.tier}: {m.name}
                        </div>
                        <div className="text-[10.5px] font-mono-tabular text-[#8B98A8] mt-0.5">
                          +{m.mvBonus} ОД · +{m.fuelBonus} Топл/ход
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Live Stat & Cost Card */}
            <div className="bg-[#141A21] border border-[#2A3441] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#E6EDF3]">
                  Расчётные характеристики ({previewModel.name})
                </span>
                <span className="font-mono-tabular text-[11px] text-[#8B98A8]">
                  Полный штат: {previewModel.fullSize} (шаг {previewModel.step}, мин. {previewModel.minFormSize})
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono-tabular">
                <div className="bg-[#182028] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8] text-[10px]">Атака (Пх / Тх)</div>
                  <div className="text-[#E6EDF3] font-semibold">
                    {previewModel.softAtk} / {previewModel.hardAtk}
                  </div>
                </div>
                <div className="bg-[#182028] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8] text-[10px]">Защита (Пх / Тх)</div>
                  <div className="text-[#E6EDF3] font-semibold">
                    {previewModel.softDef} / {previewModel.hardDef}
                  </div>
                </div>
                <div className="bg-[#182028] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8] text-[10px]">Пробитие / Броня</div>
                  <div className="text-[#E6EDF3] font-semibold">
                    {previewModel.penetration} / {previewModel.armor > 0 ? previewModel.armor : `${Math.round(previewModel.softArmor * 100)}%`}
                  </div>
                </div>
                <div className="bg-[#182028] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8] text-[10px]">ОД / Дал. / Разв.</div>
                  <div className="text-[#E6EDF3] font-semibold">
                    {previewModel.mv} / {previewModel.range} / {previewModel.recon}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#2A3441] text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[#8B98A8]">За 1 шаг ({previewModel.step}):</span>
                    <CostLabel cost={previewModel.cost} stockpile={stockpile} compact />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[#8B98A8]">Полный отряд ({previewModel.fullSize}):</span>
                    <CostLabel cost={fullCost} stockpile={stockpile} compact />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!canAct}
                  onClick={handleSubmit}
                  className="px-4 py-2 rounded bg-[#E08A3C] text-[#0F1419] text-xs font-semibold hover:bg-[#EB9B52] disabled:opacity-40 transition-colors"
                >
                  {mode === 'redesign' && selectedModel
                    ? `Выпустить модификацию Mk.${lineageStats.version}`
                    : 'Утвердить новый проект'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
