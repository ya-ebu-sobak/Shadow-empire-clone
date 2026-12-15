import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Compass, Download, RotateCcw, Route, X } from 'lucide-react';
import { EconomyLedgerModal } from './components/EconomyLedgerModal';
import { HexContextMenu } from './components/HexContextMenu';
import { HexInspector } from './components/HexInspector';
import { HexMapCanvas } from './components/HexMapCanvas';
import { PlanetSetupPanel } from './components/PlanetSetupPanel';
import { ResourceStrip } from './components/ResourceStrip';
import { FACTION_COLORS, FACTION_NAMES, ROAD_META, STATE_VERSION } from './game/constants';
import {
  computeAdvisor,
  computeFactionEconomy,
  createEmptyPrivateStockpile,
  getAutoTradeRules,
  getPrivateStockpile,
  isAutoProcureEnabled,
} from './game/economy';
import { findRoadPath, hexKey } from './game/hexMath';
import { computeFactionLogistics } from './game/logistics';
import {
  computeUnitReach,
  computeUnitTargets,
  computeVisibility,
  createSetupState,
  gameReducer,
} from './game/reducer';
import type { BuildMaterial, GameAction, GameState, MapLayerMode, RoadTier } from './game/types';

const SAVE_KEY = 'shadow_colony_save_v10';

function normalizeGameState(parsed: GameState): GameState {
  const count = parsed.players?.length ?? parsed.stockpiles?.length ?? 2;
  const privateStockpiles = Array.from({ length: count }, (_, i) => {
    const existing = parsed.privateStockpiles?.[i];
    if (!existing) return createEmptyPrivateStockpile();
    return {
      raw: { ...createEmptyPrivateStockpile().raw, ...existing.raw },
      derived: { ...createEmptyPrivateStockpile().derived, ...existing.derived },
    };
  });
  const autoProcurePrivate = Array.from({ length: count }, (_, i) =>
    parsed.autoProcurePrivate?.[i] ?? true
  );
  const autoTradeRules = Array.from({ length: count }, (_, i) =>
    parsed.autoTradeRules?.[i] ?? {}
  );
  const tiles = Array.isArray(parsed.tiles)
    ? parsed.tiles.map((t) => {
        if (!t.ruins) return t;
        const raw = t.ruins as unknown as Record<string, number | undefined>;
        if (raw.steel !== undefined && raw.fuel !== undefined && raw.water !== undefined) {
          return t;
        }
        const credits = raw.credits ?? 0;
        const steel = raw.steel ?? raw.iron ?? 0;
        const fuel = raw.fuel ?? raw.oil ?? 0;
        const rare = raw.rare !== undefined ? Number((raw.rare * 0.5).toFixed(1)) : 0;
        const water = raw.water ?? Math.round((credits + steel + fuel) * 0.028);
        const food = raw.food ?? Math.round((credits + steel + fuel) * 0.028);
        const hitech = raw.hitech ?? Math.round((credits + steel + fuel) * 0.022);
        return {
          ...t,
          ruins: {
            credits,
            steel,
            fuel,
            rare,
            water,
            food,
            hitech,
            maxTotal: Math.max(
              raw.maxTotal ?? 0,
              Math.round(credits + steel + fuel + rare + water + food + hitech)
            ),
          },
        };
      })
    : parsed.tiles;
  return {
    ...parsed,
    tiles,
    privateStockpiles,
    autoProcurePrivate,
    autoTradeRules,
  };
}

function loadSavedState(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (
      parsed &&
      parsed.version === STATE_VERSION &&
      parsed.phase === 'play' &&
      Array.isArray(parsed.villages)
    ) {
      return normalizeGameState(parsed);
    }
  } catch {
    // ignore corrupt save
  }
  return null;
}

export default function App() {
  const [state, setState] = useState<GameState>(() => createSetupState());
  const [hasSavedGame, setHasSavedGame] = useState<boolean>(() => Boolean(loadSavedState()));
  const [layer, setLayer] = useState<MapLayerMode>('terrain');
  const [godMode, setGodMode] = useState(false);
  const [selectedHex, setSelectedHex] = useState<[number, number] | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null);
  const [economyOpen, setEconomyOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [buildMaterial, setBuildMaterial] = useState<BuildMaterial>('steel');

  // RMB context menu & continuous road-dragging state
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [roadTool, setRoadTool] = useState<{
    tier: RoadTier;
    anchor: [number, number];
    material?: BuildMaterial;
  } | null>(null);
  const [hoveredHex, setHoveredHex] = useState<[number, number] | null>(null);
  const [advisorOpen, setAdvisorOpen] = useState(true);
  const [focusHex, setFocusHex] = useState<{ x: number; y: number; seq: number } | null>(null);

  useEffect(() => {
    if (state.phase === 'play') {
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(state));
        setHasSavedGame(true);
      } catch {
        // ignore storage quota errors
      }
    }
  }, [state]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setRoadTool(null);
        setContextMenu(null);
        return;
      }
      if ((e.code === 'Space' || e.key === ' ') && !e.repeat) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        if (state.phase === 'play' && state.winner === null && !economyOpen) {
          e.preventDefault();
          dispatch({ type: 'END_TURN' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.phase, state.winner, economyOpen, godMode]);

  const dispatch = (action: GameAction) => {
    setState((prev) => {
      const next = gameReducer(prev, action, godMode);
      if (action.type === 'END_TURN' || action.type === 'START_GAME' || action.type === 'RESET_TO_SETUP') {
        setSelectedUnitId(null);
        setRoadTool(null);
        setContextMenu(null);
        if (action.type !== 'END_TURN') setSelectedHex(null);
      }
      return next;
    });
  };

  const viewerFaction = useMemo(() => {
    if (state.phase === 'setup') return 0;
    if (godMode) return state.currentFaction;
    const idx = state.players.findIndex((p) => !p.isAI);
    return idx >= 0 ? idx : state.currentFaction;
  }, [state.phase, state.currentFaction, state.players, godMode]);

  const canAct =
    state.phase === 'play' &&
    state.winner === null &&
    (godMode || !state.players[state.currentFaction]?.isAI);

  const visible = useMemo(
    () => computeVisibility(state, viewerFaction),
    [state, viewerFaction]
  );

  const logistics = useMemo(
    () => computeFactionLogistics(state, viewerFaction),
    [state, viewerFaction]
  );

  const economy = useMemo(
    () => computeFactionEconomy(state, viewerFaction, logistics),
    [state, viewerFaction, logistics]
  );

  const advisorNotes = useMemo(
    () => (state.phase === 'play' ? computeAdvisor(state, viewerFaction, economy) : []),
    [state, viewerFaction, economy]
  );

  const selectedUnit = useMemo(
    () => (selectedUnitId ? state.units.find((u) => u.id === selectedUnitId) ?? null : null),
    [state.units, selectedUnitId]
  );

  const reachable = useMemo(() => {
    if (!selectedUnit || !canAct || selectedUnit.owner !== state.currentFaction || selectedUnit.mv <= 0 || selectedUnit.attacked) {
      return null;
    }
    return computeUnitReach(state, selectedUnit);
  }, [state, selectedUnit, canAct]);

  const targets = useMemo(() => {
    if (!selectedUnit || !canAct || selectedUnit.owner !== state.currentFaction || selectedUnit.attacked) {
      return null;
    }
    return computeUnitTargets(state, selectedUnit, visible);
  }, [state, selectedUnit, canAct, visible]);

  const roadPreviewPath = useMemo(() => {
    if (!roadTool || !hoveredHex || state.phase !== 'play') return null;
    return findRoadPath(
      state.tiles,
      state.width,
      state.height,
      roadTool.anchor,
      hoveredHex,
      roadTool.tier,
      state.currentFaction
    );
  }, [roadTool, hoveredHex, state.phase, state.tiles, state.width, state.height, state.currentFaction]);

  const roadPreviewNewSegments = useMemo(() => {
    if (!roadPreviewPath || !roadTool) return 0;
    let count = 0;
    for (const [rx, ry] of roadPreviewPath) {
      const tile = state.tiles[ry * state.width + rx];
      if (tile && tile.road < roadTool.tier) count++;
    }
    return count;
  }, [roadPreviewPath, roadTool, state.tiles, state.width]);

  // LMB: ONLY selection (or committing a road segment when roadTool is active)
  const handleHexLeftClick = (x: number, y: number) => {
    if (state.phase !== 'play') return;
    setContextMenu(null);

    if (roadTool && canAct) {
      const path = findRoadPath(
        state.tiles,
        state.width,
        state.height,
        roadTool.anchor,
        [x, y],
        roadTool.tier,
        state.currentFaction
      );
      if (path && path.length > 0) {
        dispatch({
          type: 'BUILD_ROAD_PATH',
          path,
          tier: roadTool.tier,
          material: roadTool.material ?? buildMaterial,
        });
        setRoadTool({ ...roadTool, anchor: [x, y] });
        setSelectedHex([x, y]);
      }
      return;
    }

    const k = hexKey(x, y);
    const unitHere = state.units.find(
      (u) => u.x === x && u.y === y && (u.owner === viewerFaction || visible.has(k))
    );
    setSelectedHex([x, y]);
    setSelectedUnitId(unitHere ? unitHere.id : null);
  };

  // RMB: Move/Attack selected unit OR open context build menu on empty hex (or cancel roadTool)
  const handleHexRightClick = (x: number, y: number, clientX: number, clientY: number) => {
    if (state.phase !== 'play') return;

    if (roadTool) {
      setRoadTool(null);
      return;
    }

    if (!canAct) return;

    const k = hexKey(x, y);
    if (selectedUnit && selectedUnit.owner === state.currentFaction) {
      const enemy = state.units.find(
        (u) => u.owner !== selectedUnit.owner && u.x === x && u.y === y && visible.has(k)
      );
      if (enemy && targets?.has(enemy.id)) {
        dispatch({ type: 'ATTACK_UNIT', attackerId: selectedUnit.id, defenderId: enemy.id });
        setSelectedHex([x, y]);
        setContextMenu(null);
        return;
      }
      if (reachable?.has(k)) {
        const rem = reachable.get(k) ?? 0;
        dispatch({ type: 'MOVE_UNIT', unitId: selectedUnit.id, x, y, remainingMv: rem });
        setSelectedHex([x, y]);
        setContextMenu(null);
        return;
      }
    }

    // Open build context menu on any passable hex (or owned city hex)
    const tile = state.tiles[y * state.width + x];
    const city = state.cities.find((c) => c.x === x && c.y === y);
    const canBuildOnCity = Boolean(city && city.owner === state.currentFaction);
    const canBuildOnHex = !city;
    if (
      tile &&
      (canBuildOnCity || canBuildOnHex) &&
      tile.terrain !== 0 &&
      tile.terrain !== 6
    ) {
      setSelectedHex([x, y]);
      setSelectedUnitId(null);
      setContextMenu({ x, y, clientX, clientY });
    }
  };

  const handleStartRoadDrag = (
    x: number,
    y: number,
    tier: RoadTier,
    material: BuildMaterial = buildMaterial
  ) => {
    setRoadTool({ tier, anchor: [x, y], material });
    setSelectedHex([x, y]);
  };

  const handleExportSave = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shadow-colony-${state.planetName}-turn-${state.turn}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as GameState;
      if (parsed && parsed.version === STATE_VERSION && Array.isArray(parsed.tiles)) {
        setState(normalizeGameState(parsed));
        setSelectedHex(null);
        setSelectedUnitId(null);
        setRoadTool(null);
      }
    } catch {
      // ignore invalid file
    }
  };

  const handleReset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 3000);
      return;
    }
    setConfirmReset(false);
    dispatch({ type: 'RESET_TO_SETUP' });
  };

  const layers: { id: MapLayerMode; label: string }[] = [
    { id: 'terrain', label: 'Ландшафт' },
    { id: 'resources', label: 'Ресурсы' },
    { id: 'logistics', label: 'Логистика' },
    { id: 'territory', label: 'Территория' },
  ];

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0F1419] text-[#E6EDF3] overflow-hidden">
      {/* 3-Zone Top Bar */}
      <header className="h-12 shrink-0 bg-[#182028] border-b border-[#2A3441] px-4 flex items-center justify-between gap-8">
        <span className="text-base font-bold tracking-tight text-[#E6EDF3] whitespace-nowrap shrink-0">
          Shadow Colony
        </span>

        <nav className="flex items-center gap-1.5 overflow-x-auto">
          {layers.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setLayer(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                layer === item.id
                  ? 'bg-[#2A3441] text-[#E6EDF3]'
                  : 'text-[#8B98A8] hover:text-[#E6EDF3]'
              }`}
            >
              {item.label}
            </button>
          ))}
          {state.phase === 'play' && (
            <button
              type="button"
              onClick={() => setEconomyOpen(true)}
              className="px-3 py-1.5 text-xs font-medium rounded text-[#E08A3C] hover:bg-[#E08A3C]/10 transition-colors whitespace-nowrap shrink-0"
            >
              Экономика
            </button>
          )}
        </nav>

        <div className="shrink-0">
          {state.phase === 'play' ? (
            <button
              type="button"
              disabled={state.winner !== null}
              title="Конец хода (Пробел)"
              onClick={() => dispatch({ type: 'END_TURN' })}
              className="px-4 py-1.5 rounded bg-[#E08A3C] text-[#0F1419] text-xs font-semibold hover:bg-[#EB9B52] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              Конец хода
            </button>
          ) : (
            <button
              type="button"
              onClick={() => dispatch({ type: 'START_GAME' })}
              className="px-4 py-1.5 rounded bg-[#E08A3C] text-[#0F1419] text-xs font-semibold hover:bg-[#EB9B52] transition-colors whitespace-nowrap shrink-0"
            >
              Начать игру
            </button>
          )}
        </div>
      </header>

      {/* Workspace Toolbar & Resource Strip */}
      {state.phase === 'play' && (
        <>
          <div className="bg-[#182028] border-b border-[#2A3441] px-4 py-1.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                Ход {state.turn}
              </span>
              <span className="text-[#64748B]">·</span>
              <span className="text-[#8B98A8]">{state.planetName}</span>
              <span className="text-[#64748B]">·</span>
              <span className="flex items-center gap-1.5 font-medium text-[#E6EDF3]">
                <span
                  className="inline-block w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: FACTION_COLORS[state.currentFaction] }}
                />
                {FACTION_NAMES[state.currentFaction]}
              </span>
            </div>

            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 text-[#8B98A8] hover:text-[#E6EDF3] cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={godMode}
                  onChange={(e) => setGodMode(e.target.checked)}
                  className="accent-[#E08A3C]"
                />
                <span>Тест: за все фракции</span>
              </label>

              <button
                type="button"
                onClick={handleExportSave}
                className="flex items-center gap-1 text-[#8B98A8] hover:text-[#E6EDF3] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Экспорт</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                className={`flex items-center gap-1 whitespace-nowrap ${
                  confirmReset ? 'text-[#EF4444] font-semibold' : 'text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{confirmReset ? 'Точно сбросить?' : 'Новая планета'}</span>
              </button>
            </div>
          </div>

          <ResourceStrip
            stockpile={state.stockpiles[viewerFaction]}
            privateStockpile={getPrivateStockpile(state, viewerFaction)}
            economy={economy}
            cities={state.cities.filter((c) => c.owner === viewerFaction)}
          />
        </>
      )}

      {/* Main Content: Hex Canvas + Right Contextual Panel */}
      <main className="relative flex-1 min-h-0 flex">
        <div className="relative flex-1 min-w-0 h-full flex">
          <HexMapCanvas
            state={state}
            layer={layer}
            viewerFaction={viewerFaction}
            visible={visible}
            logistics={logistics}
            selectedHex={selectedHex}
            selectedUnitId={selectedUnitId}
            reachable={reachable}
            targets={targets}
            roadPreviewPath={roadPreviewPath}
            focusHex={focusHex}
            onHexClick={handleHexLeftClick}
            onHexRightClick={handleHexRightClick}
            onHexHover={setHoveredHex}
          />

          {/* Advisor Panel */}
          {state.phase === 'play' && advisorNotes.length > 0 && (
            <div className="absolute top-3 left-3 z-20 w-72 max-w-[calc(100%-1.5rem)] bg-[#182028]/95 border border-[#2A3441] rounded-lg shadow-xl overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setAdvisorOpen((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-[#141A21]/90 hover:bg-[#1E2732] transition-colors"
              >
                <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                  <Compass className="w-3.5 h-3.5 text-[#E08A3C]" />
                  <span>Советник</span>
                  <span className="font-mono-tabular text-[11px] text-[#E08A3C]">
                    ({advisorNotes.length})
                  </span>
                </span>
                {advisorOpen ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[#8B98A8]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#8B98A8]" />
                )}
              </button>
              {advisorOpen && (
                <ul className="max-h-52 overflow-y-auto divide-y divide-[#2A3441]/70">
                  {advisorNotes.map((note, idx) => {
                    const hasCoords = note.x !== undefined && note.y !== undefined;
                    const dotColor =
                      note.kind === 'ruins'
                        ? 'bg-[#FACC15]'
                        : note.kind === 'ruins_far'
                          ? 'bg-[#E08A3C]'
                          : note.kind === 'energy' || note.kind === 'road'
                            ? 'bg-[#EF4444]'
                            : 'bg-[#F59E0B]';
                    return (
                      <li key={idx}>
                        <button
                          type="button"
                          disabled={!hasCoords}
                          onClick={() => {
                            if (note.x !== undefined && note.y !== undefined) {
                              setSelectedHex([note.x, note.y]);
                              setSelectedUnitId(null);
                              setFocusHex((prev) => ({
                                x: note.x!,
                                y: note.y!,
                                seq: (prev?.seq ?? 0) + 1,
                              }));
                            }
                          }}
                          className={`w-full px-3 py-2 text-left flex items-start gap-2 transition-colors ${
                            hasCoords
                              ? 'hover:bg-[#232D38] cursor-pointer'
                              : 'cursor-default opacity-90'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full shrink-0 mt-1 ${dotColor}`} />
                          <span className="flex-1 text-[11px] text-[#E6EDF3] leading-snug">
                            {note.text}
                          </span>
                          {hasCoords && (
                            <span className="font-mono-tabular text-[10px] text-[#8B98A8] shrink-0 mt-0.5">
                              [{note.x},{note.y}]
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Road Dragging Floating Mode Banner */}
          {roadTool && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#182028]/95 border border-[#E08A3C] rounded-lg px-3.5 py-2 flex items-center gap-3 text-xs shadow-xl">
              <Route className="w-4 h-4 text-[#E08A3C] shrink-0" />
              <div>
                <span className="font-semibold text-[#E6EDF3]">
                  Прокладка: {ROAD_META[roadTool.tier].name}
                  {roadTool.tier === 1 && (
                    <span className="text-[#8B98A8] font-normal ml-1">
                      ({(roadTool.material ?? buildMaterial) === 'timber' ? 'дерево' : 'сталь'})
                    </span>
                  )}
                </span>
                <span className="text-[#8B98A8] ml-2">
                  {roadPreviewNewSegments > 0
                    ? `трасса ${roadPreviewNewSegments} гекс. · ЛКМ — построить`
                    : 'наведите на цель и нажмите ЛКМ · ПКМ / Esc — выход'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRoadTool(null)}
                className="p-1 rounded text-[#8B98A8] hover:text-[#E6EDF3]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {state.phase === 'setup' ? (
          <PlanetSetupPanel
            state={state}
            hasSavedGame={hasSavedGame}
            onDispatch={dispatch}
            onLoadSaved={() => {
              const saved = loadSavedState();
              if (saved) setState(saved);
            }}
            onImportJson={handleImportJson}
          />
        ) : (
          <HexInspector
            state={state}
            selectedHex={selectedHex}
            selectedUnitId={selectedUnitId}
            viewerFaction={viewerFaction}
            canAct={canAct}
            logistics={logistics}
            economy={economy}
            visible={visible}
            buildMaterial={buildMaterial}
            onChangeBuildMaterial={setBuildMaterial}
            onDispatch={dispatch}
            onStartRoadDrag={handleStartRoadDrag}
          />
        )}
      </main>

      {/* RMB Context Build Menu */}
      {contextMenu && state.phase === 'play' && canAct && (
        <HexContextMenu
          state={state}
          x={contextMenu.x}
          y={contextMenu.y}
          clientX={contextMenu.clientX}
          clientY={contextMenu.clientY}
          viewerFaction={viewerFaction}
          logistics={logistics}
          economy={economy}
          waterBonus={economy.waterRatio >= 1 ? 1.3 : 0.85}
          buildMaterial={buildMaterial}
          onChangeBuildMaterial={setBuildMaterial}
          onClose={() => setContextMenu(null)}
          onDispatch={dispatch}
          onBuildHex={(bx, by, building, resource, material) =>
            dispatch({ type: 'BUILD_HEX', x: bx, y: by, building, resource, material })
          }
          onBuildCity={(cityId, building, material) =>
            dispatch({ type: 'BUILD_CITY', cityId, building, material })
          }
          onCancelCityProject={(cityId) =>
            dispatch({ type: 'CANCEL_CITY_PROJECT', cityId })
          }
          onStartRoadDrag={handleStartRoadDrag}
        />
      )}

      {/* Economy Ledger Modal */}
      {state.phase === 'play' && (
        <EconomyLedgerModal
          open={economyOpen}
          onClose={() => setEconomyOpen(false)}
          stockpile={state.stockpiles[viewerFaction]}
          privateStockpile={getPrivateStockpile(state, viewerFaction)}
          autoProcure={isAutoProcureEnabled(state, viewerFaction)}
          autoTradeRules={getAutoTradeRules(state, viewerFaction)}
          canAct={canAct}
          onDispatch={dispatch}
          economy={economy}
          cities={state.cities.filter((c) => c.owner === viewerFaction)}
          villages={state.villages}
          factionName={FACTION_NAMES[viewerFaction]}
          turn={state.turn}
        />
      )}

      {/* Victory Modal */}
      {state.winner !== null && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[#182028] border border-[#2A3441] rounded-lg p-6 max-w-sm w-full space-y-4">
            <h3 className="text-lg font-semibold text-[#E6EDF3]">
              Победа: {FACTION_NAMES[state.winner]}
            </h3>
            <p className="text-xs text-[#8B98A8]">
              Все соперники на планете {state.planetName} капитулировали на {state.turn}-м ходу.
            </p>
            <button
              type="button"
              onClick={() => dispatch({ type: 'RESET_TO_SETUP' })}
              className="w-full py-2 px-4 rounded bg-[#E08A3C] text-[#0F1419] text-sm font-semibold hover:bg-[#EB9B52]"
            >
              Новая планета
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
