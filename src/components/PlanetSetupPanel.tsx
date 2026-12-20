import React from 'react';
import { Dices, Play, Upload } from 'lucide-react';
import {
  CLIMATE_LABELS,
  MAP_SIZE_LABELS,
  RUGGED_LABELS,
  WATER_LABELS,
} from '../game/constants';
import type { GameAction, GameState, PlanetConfig } from '../game/types';

interface PlanetSetupPanelProps {
  state: GameState;
  hasSavedGame: boolean;
  onDispatch: (action: GameAction) => void;
  onLoadSaved: () => void;
  onImportJson: (json: string) => void;
}

export const PlanetSetupPanel: React.FC<PlanetSetupPanelProps> = ({
  state,
  hasSavedGame,
  onDispatch,
  onLoadSaved,
  onImportJson,
}) => {
  const cfg = state.config;

  const update = <K extends keyof PlanetConfig>(key: K, val: PlanetConfig[K]) => {
    onDispatch({ type: 'UPDATE_CONFIG', patch: { [key]: val } });
  };

  const depositCounts = state.tiles.reduce<Record<string, number>>((acc, t) => {
    if (t.deposit) acc[t.deposit.type] = (acc[t.deposit.type] ?? 0) + 1;
    if (t.terrain === 2) acc.forest = (acc.forest ?? 0) + 1;
    if (t.ruins) acc.ruins = (acc.ruins ?? 0) + 1;
    return acc;
  }, {});

  return (
    <aside className="w-80 lg:w-[340px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto p-4 space-y-5">
      <div>
        <div className="text-xs text-[#8B98A8]">Генератор планеты</div>
        <h2 className="text-lg font-semibold text-[#E6EDF3] mt-0.5">
          {state.planetName}
        </h2>
        <div className="font-mono-tabular text-xs text-[#8B98A8] mt-1">
          {state.width}×{state.height} гексов · Зерно {cfg.seed}
        </div>
      </div>

      <div className="space-y-3">
        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Размер планеты</span>
          <select
            value={cfg.size}
            onChange={(e) => update('size', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {MAP_SIZE_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Водные массивы</span>
          <select
            value={cfg.water}
            onChange={(e) => update('water', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {WATER_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Климат и влажность</span>
          <select
            value={cfg.climate}
            onChange={(e) => update('climate', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {CLIMATE_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Горы, кратеры и хребты</span>
          <select
            value={cfg.ruggedness}
            onChange={(e) => update('ruggedness', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {RUGGED_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Фракции на планете</span>
          <select
            value={cfg.players}
            onChange={(e) => update('players', Number(e.target.value))}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? '1 фракция (без ИИ)' : `${n} фракции`}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-start gap-2.5 bg-[#141A21] border border-[#2A3441] rounded px-3 py-2.5 cursor-pointer hover:border-[#8B98A8] transition-colors">
          <input
            type="checkbox"
            checked={Boolean(cfg.debugLogEnabled)}
            onChange={(e) => update('debugLogEnabled', e.target.checked)}
            className="mt-0.5 accent-[#E08A3C]"
          />
          <span className="text-xs leading-snug">
            <span className="block text-[#E6EDF3] font-medium">Логирование</span>
            <span className="block text-[11px] text-[#8B98A8] mt-0.5">
              Аудит 3 кошельков, ресурсов и каждого нейтрального города (JSON/CSV)
            </span>
          </span>
        </label>
      </div>

      {/* Preview Deposit Summary */}
      <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-1.5 text-xs">
        <div className="font-semibold text-[#E6EDF3]">Разведка ресурсов</div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-[#8B98A8]">
          <div>Железо (Fe): {depositCounts.iron ?? 0}</div>
          <div>Леса (Др): {depositCounts.forest ?? 0}</div>
          <div>Вода (H₂O): {depositCounts.water ?? 0}</div>
          <div>Уголь (C): {depositCounts.coal ?? 0}</div>
          <div>Нефть (CH): {depositCounts.oil ?? 0}</div>
          <div>Редкозем. (La): {depositCounts.rare ?? 0}</div>
          <div>Уран (U): {depositCounts.uranium ?? 0}</div>
          <div>Руины (РН): {depositCounts.ruins ?? 0}</div>
          <div>Реки (гран.): {state.riverEdges.length}</div>
          <div>Городов: {state.cities.length}</div>
          <div>Деревень: {state.villages.length}</div>
        </div>
      </div>

      <div className="space-y-2 pt-1">
        <button
          type="button"
          onClick={() => onDispatch({ type: 'START_GAME' })}
          className="w-full py-2.5 px-4 rounded bg-[#E08A3C] text-[#0F1419] font-semibold text-sm hover:bg-[#EB9B52] transition-colors flex items-center justify-center gap-2"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>Начать колонизацию</span>
        </button>

        <button
          type="button"
          onClick={() => onDispatch({ type: 'RANDOMIZE_SEED' })}
          className="w-full py-2 px-4 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#8B98A8] text-xs text-[#E6EDF3] transition-colors flex items-center justify-center gap-2"
        >
          <Dices className="w-4 h-4" />
          <span>Новая планета</span>
        </button>

        {hasSavedGame && (
          <button
            type="button"
            onClick={onLoadSaved}
            className="w-full py-2 px-4 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-xs text-[#E6EDF3] transition-colors"
          >
            Продолжить сохранённую партию
          </button>
        )}

        <label className="w-full py-2 px-4 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#8B98A8] text-xs text-[#8B98A8] transition-colors flex items-center justify-center gap-2 cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          <span>Импорт сейва (JSON)</span>
          <input
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              file.text().then(onImportJson);
              e.target.value = '';
            }}
          />
        </label>
      </div>
    </aside>
  );
};
