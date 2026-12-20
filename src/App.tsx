import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Compass, Download, RotateCcw, Route, X } from 'lucide-react';
import { ArtisanalAmmoModal } from './components/ArtisanalAmmoModal';
import { BattleReportModal } from './components/BattleReportModal';
import { CombatPreviewTooltip } from './components/CombatPreviewTooltip';
import { EconomyLedgerModal } from './components/EconomyLedgerModal';
import { EconomyLogModal } from './components/EconomyLogModal';
import { HexContextMenu } from './components/HexContextMenu';
import { HexInspector } from './components/HexInspector';
import { HexMapCanvas } from './components/HexMapCanvas';
import { ModelDesignPanel } from './components/ModelDesignPanel';
import { PlanetSetupPanel } from './components/PlanetSetupPanel';
import { ReservesPanel } from './components/ReservesPanel';
import { ResourceStrip } from './components/ResourceStrip';
import {
  FACTION_COLORS,
  FACTION_NAMES,
  MORALE_CFG,
  PHYSICAL_RESOURCE_KEYS,
  READINESS_CFG,
  ROAD_META,
  STATE_VERSION,
  UNIT_DEFS,
  addStockpilePhysicalValue,
  ensureCityMarketPrices,
  getStockpilePhysicalValue,
  rollAncientGeneratorOutput,
} from './game/constants';
import { computeCombatPreview, computeDetection } from './game/combat';
import { createStarterModelsForFaction, getUnitModel, roundToStep } from './game/design';
import {
  computeAdvisor,
  computeFactionEconomy,
  createEmptyPrivateStockpile,
  createStarterStockpile,
  getAutoTradeRules,
  getPrivateStockpile,
  isAutoProcureEnabled,
  isAutoProcureEnergyEnabled,
  isAutoProcureLogisticsEnabled,
} from './game/economy';
import { findRoadPath, getNeighbors, getRoadEdgeTier, hexKey, setRoadEdgeTier } from './game/hexMath';
import {
  computeFactionLogistics,
  ensureCityStocks,
  reclaimTerritory,
  syncFactionStockpilesFromCities,
} from './game/logistics';
import { computeUnitMoveArrow, type UnitMoveArrow } from './game/movement';
import { ensureLootRegionsAndGangs, ensureRaiderModels } from './game/raiders';
import {
  computeUnitReach,
  computeUnitTargets,
  computeVisibility,
  createSetupState,
  gameReducer,
  syncHqInvariants,
} from './game/reducer';
import type {
  BuildMaterial,
  GameAction,
  GameState,
  MapLayerMode,
  RoadTier,
  Unit,
  UnitModel,
} from './game/types';

const SAVE_KEY = 'shadow_colony_save_v10';

function normalizeGameState(parsed: GameState): GameState {
  const count = parsed.players?.length ?? parsed.stockpiles?.length ?? 2;
  const starterStock = createStarterStockpile();
  const emptyPriv = createEmptyPrivateStockpile();

  const stockpiles = Array.from({ length: count }, (_, i) => {
    const existing = parsed.stockpiles?.[i];
    if (!existing) return createStarterStockpile();
    return {
      raw: { ...starterStock.raw, ...existing.raw },
      derived: {
        ...starterStock.derived,
        ...existing.derived,
        ammo: existing.derived?.ammo ?? 80,
      },
    };
  });

  const privateStockpiles = Array.from({ length: count }, (_, i) => {
    const existing = parsed.privateStockpiles?.[i];
    if (!existing) return createEmptyPrivateStockpile();
    return {
      raw: { ...emptyPriv.raw, ...existing.raw },
      derived: { ...emptyPriv.derived, ...existing.derived },
    };
  });
  const autoProcurePrivate = Array.from({ length: count }, (_, i) =>
    parsed.autoProcurePrivate?.[i] ?? true
  );
  const autoProcureEnergy = Array.from({ length: count }, (_, i) =>
    parsed.autoProcureEnergy?.[i] ?? true
  );
  const autoProcureLogistics = Array.from({ length: count }, (_, i) =>
    parsed.autoProcureLogistics?.[i] ?? true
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

  let models: UnitModel[] = Array.isArray(parsed.models) ? [...parsed.models] : [];
  let nextModelId = parsed.nextModelId ?? 1;
  models = models.filter((m) => m.chassis in UNIT_DEFS);
  if (models.length === 0) {
    for (let f = 0; f < count; f++) {
      const starter = createStarterModelsForFaction(f, nextModelId);
      models.push(...starter.models);
      nextModelId = starter.nextModelId;
    }
  }

  const validModelIds = new Set(models.map((m) => m.id));
  const migratedUnits: Unit[] = Array.isArray(parsed.units)
    ? parsed.units
        .filter((u) => u.type in UNIT_DEFS)
        .map((u) => {
        const model =
          (u.modelId ? models.find((m) => m.id === u.modelId) : undefined) ??
          models.find((m) => m.faction === u.owner && m.chassis === u.type) ??
          models[0];
        const size =
          u.size ??
          roundToStep(
            ((u.hp ?? 10) / 10) * model.fullSize,
            model.step,
            model.step,
            model.fullSize
          );
        const cap = Number((model.supplyCapacity * (size / Math.max(1, model.fullSize))).toFixed(2));
        return {
          ...u,
          modelId: u.modelId ?? model.id,
          size,
          morale: u.morale ?? MORALE_CFG.start,
          readiness: u.readiness ?? READINESS_CFG.start,
          experience: u.experience ?? 0,
          entrenchment: u.entrenchment ?? 0,
          fuel: u.fuel ?? cap,
          ammo: u.ammo ?? cap,
          food: u.food ?? cap,
          breakthrough: u.breakthrough ?? 0,
          suppression: u.suppression ?? 0,
          recentLossFrac: u.recentLossFrac ?? 0,
          carriedBy: u.carriedBy ?? null,
          cargoUnitId: u.cargoUnitId ?? null,
          isHq: u.isHq ?? false,
          hqId: u.hqId ?? null,
          attachedIds: Array.isArray(u.attachedIds) ? u.attachedIds : [],
        };
      })
    : [];

  // Ensure each surviving faction has at least one HQ if migrating from v11
  for (let f = 0; f < count; f++) {
    const fUnits = migratedUnits.filter((u) => u.owner === f && u.carriedBy === null);
    if (fUnits.length > 0 && !fUnits.some((u) => u.isHq)) {
      const candidate = fUnits.find((u) => u.type === 'inf') ?? fUnits[0];
      candidate.isHq = true;
    }
  }

  const villages = Array.isArray(parsed.villages)
    ? parsed.villages.map((v) => {
        if ((parsed.version ?? 0) < 14) {
          const pop = Math.max(5000, Math.min(75000, Math.round(v.pop * 5)));
          const maxPop = Math.min(75000, Math.max(pop, Math.round((v.maxPop ?? v.pop) * 5)));
          return { ...v, pop, maxPop };
        }
        return v;
      })
    : [];

  const cities = Array.isArray(parsed.cities)
    ? parsed.cities.map((c) => {
        const nextCity = {
          ...c,
          buildings: {
            ...c.buildings,
            warehouse: c.buildings?.warehouse ?? 0,
          },
          powerGridOutput: c.powerGridOutput ?? rollAncientGeneratorOutput(),
        };
        ensureCityStocks(nextCity);
        ensureCityMarketPrices(nextCity);
        return nextCity;
      })
    : parsed.cities;

  // Migrate legacy saves that did not store explicit roadEdges
  let roadEdges: Record<string, RoadTier> = parsed.roadEdges ? { ...parsed.roadEdges } : {};
  if (!parsed.roadEdges && Array.isArray(tiles) && parsed.width > 0 && parsed.height > 0) {
    for (const t of tiles) {
      if (t.road <= 0) continue;
      for (const [nx, ny] of getNeighbors(t.x, t.y, parsed.width, parsed.height)) {
        const nt = tiles[ny * parsed.width + nx];
        if (nt && nt.road > 0) {
          setRoadEdgeTier(roadEdges, t.x, t.y, nx, ny, Math.min(t.road, nt.road) as RoadTier);
        }
      }
    }
  }

  const normalized: GameState = {
    ...parsed,
    version: STATE_VERSION,
    tiles,
    roadEdges,
    cities,
    villages,
    models,
    nextModelId,
    units: migratedUnits,
    reserves: Array.isArray(parsed.reserves)
      ? parsed.reserves.filter((r) => validModelIds.has(r.modelId))
      : [],
    trainingQueue: Array.isArray(parsed.trainingQueue)
      ? parsed.trainingQueue.filter((o) => validModelIds.has(o.modelId))
      : [],
    nextOrderId: parsed.nextOrderId ?? 1,
    returnQueue: Array.isArray(parsed.returnQueue) ? parsed.returnQueue : [],
    lastBattleReport: parsed.lastBattleReport ?? null,
    nextReportId: parsed.nextReportId ?? 1,
    stockpiles,
    privateStockpiles,
    cargoShipments: Array.isArray(parsed.cargoShipments) ? parsed.cargoShipments : [],
    nextShipmentId: parsed.nextShipmentId ?? 1,
    autoProcurePrivate,
    autoProcureEnergy,
    autoProcureLogistics,
    autoTradeRules,
    config: {
      ...parsed.config,
      debugLogEnabled: Boolean(parsed.config?.debugLogEnabled),
    },
    debugLog: parsed.debugLog
      ? {
          turnEntries: Array.isArray(parsed.debugLog.turnEntries)
            ? parsed.debugLog.turnEntries
            : [],
          actionEvents: Array.isArray(parsed.debugLog.actionEvents)
            ? parsed.debugLog.actionEvents
            : [],
          nextEntryId: parsed.debugLog.nextEntryId ?? 1,
          nextEventId: parsed.debugLog.nextEventId ?? 1,
          droppedTurns: parsed.debugLog.droppedTurns ?? 0,
          droppedEvents: parsed.debugLog.droppedEvents ?? 0,
        }
      : undefined,
  };

  // Migrate pre-v15 empire stockpiles into owned city warehouses once
  if ((parsed.version ?? 0) < 15) {
    for (let f = 0; f < count; f++) {
      const fCities = normalized.cities.filter((c) => c.owner === f);
      if (fCities.length === 0) continue;
      const capCity = fCities.find((c) => c.isCapital) ?? fCities[0];
      const pubSum = stockpiles[f];
      const privSum = privateStockpiles[f];
      if (pubSum) {
        for (const r of PHYSICAL_RESOURCE_KEYS) {
          addStockpilePhysicalValue(capCity.publicStock, r, getStockpilePhysicalValue(pubSum, r));
        }
      }
      if (privSum) {
        for (const r of PHYSICAL_RESOURCE_KEYS) {
          addStockpilePhysicalValue(capCity.privateStock, r, getStockpilePhysicalValue(privSum, r));
        }
      }
    }
  }
  syncFactionStockpilesFromCities(normalized);
  ensureRaiderModels(normalized);
  ensureLootRegionsAndGangs(normalized);
  syncHqInvariants(normalized);
  reclaimTerritory(normalized);
  return normalized;
}

function loadSavedState(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (
      parsed &&
      (parsed.version ?? 0) >= 11 &&
      (parsed.version ?? 0) <= STATE_VERSION &&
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
  const [selectedUnitIds, setSelectedUnitIds] = useState<number[]>([]);
  const [economyOpen, setEconomyOpen] = useState(false);
  const [economyLogOpen, setEconomyLogOpen] = useState(false);
  const [reservesOpen, setReservesOpen] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [artisanalAmmoOpen, setArtisanalAmmoOpen] = useState(false);
  const [battleReportOpen, setBattleReportOpen] = useState(false);
  const lastSeenReportIdRef = useRef<number | null>(null);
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
  const handleHexHover = useCallback((hex: [number, number] | null) => {
    setHoveredHex((prev) => {
      if (prev === hex) return prev;
      if (prev && hex && prev[0] === hex[0] && prev[1] === hex[1]) return prev;
      return hex;
    });
  }, []);
  const [advisorOpen, setAdvisorOpen] = useState(true);
  const [focusHex, setFocusHex] = useState<{ x: number; y: number; seq: number } | null>(null);

  useEffect(() => {
    const rep = state.lastBattleReport;
    if (rep && rep.id !== lastSeenReportIdRef.current) {
      lastSeenReportIdRef.current = rep.id;
      const isPlayerTurnOrViewer =
        rep.attackerOwner === (godMode ? state.currentFaction : state.players.findIndex((p) => !p.isAI)) ||
        rep.defenderOwner === (godMode ? state.currentFaction : state.players.findIndex((p) => !p.isAI));
      if (isPlayerTurnOrViewer) {
        setBattleReportOpen(true);
      }
    }
  }, [state.lastBattleReport, godMode, state.currentFaction, state.players]);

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
    setSelectedUnitIds((prev) => {
      if (prev.length === 0) return prev;
      const aliveIds = new Set(
        state.units.filter((u) => u.carriedBy === null).map((u) => u.id)
      );
      const filtered = prev.filter((id) => aliveIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [state.units]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setRoadTool(null);
        setContextMenu(null);
        setEconomyOpen(false);
        setEconomyLogOpen(false);
        setReservesOpen(false);
        setDesignOpen(false);
        setArtisanalAmmoOpen(false);
        setBattleReportOpen(false);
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
        if (
          state.phase === 'play' &&
          state.winner === null &&
          !economyOpen &&
          !economyLogOpen &&
          !reservesOpen &&
          !designOpen &&
          !artisanalAmmoOpen &&
          !battleReportOpen
        ) {
          e.preventDefault();
          dispatch({ type: 'END_TURN' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.phase, state.winner, economyOpen, economyLogOpen, reservesOpen, designOpen, artisanalAmmoOpen, battleReportOpen, godMode]);

  const dispatch = (action: GameAction) => {
    if (action.type === 'END_TURN' || action.type === 'START_GAME' || action.type === 'RESET_TO_SETUP') {
      setSelectedUnitIds([]);
      setRoadTool(null);
      setContextMenu(null);
      if (action.type !== 'END_TURN') setSelectedHex(null);
    }
    setState((prev) => gameReducer(prev, action, godMode));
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

  const detectionMap = useMemo(
    () => computeDetection(state, viewerFaction),
    [state, viewerFaction]
  );

  const selectedUnits = useMemo(() => {
    if (selectedUnitIds.length === 0) return [];
    const idSet = new Set(selectedUnitIds);
    return state.units.filter((u) => idSet.has(u.id) && u.carriedBy === null);
  }, [state.units, selectedUnitIds]);

  const selectedOwnUnits = useMemo(
    () => selectedUnits.filter((u) => u.owner === state.currentFaction),
    [selectedUnits, state.currentFaction]
  );

  const reachable = useMemo(() => {
    if (!canAct || selectedOwnUnits.length === 0) return null;
    const moving = selectedOwnUnits.filter((u) => u.mv > 0);
    if (moving.length === 0) return null;
    if (moving.length === 1) return computeUnitReach(state, moving[0], detectionMap);

    const combined = new Map<string, number>();
    for (const u of moving) {
      const r = computeUnitReach(state, u, detectionMap);
      for (const [k, rem] of r.entries()) {
        const prev = combined.get(k);
        if (prev === undefined || rem > prev) combined.set(k, rem);
      }
    }
    return combined;
  }, [state, selectedOwnUnits, canAct, detectionMap]);

  const targets = useMemo(() => {
    if (!canAct || selectedOwnUnits.length === 0) return null;
    if (selectedOwnUnits.length === 1) {
      return computeUnitTargets(state, selectedOwnUnits[0], visible, detectionMap);
    }
    const combined = new Set<number>();
    for (const u of selectedOwnUnits) {
      const t = computeUnitTargets(state, u, visible, detectionMap);
      for (const id of t) combined.add(id);
    }
    return combined;
  }, [state, selectedOwnUnits, canAct, visible, detectionMap]);

  const moveArrows = useMemo<UnitMoveArrow[]>(() => {
    if (!canAct || selectedOwnUnits.length === 0 || !hoveredHex) return [];
    const [hx, hy] = hoveredHex;
    const arrows: UnitMoveArrow[] = [];
    for (const u of selectedOwnUnits) {
      if (u.carriedBy !== null) continue;
      const arrow = computeUnitMoveArrow(state, u, hx, hy, detectionMap);
      if (arrow) arrows.push(arrow);
    }
    return arrows;
  }, [state, canAct, selectedOwnUnits, detectionMap, hoveredHex?.[0], hoveredHex?.[1]]);

  const hoveredCombat = useMemo(() => {
    if (
      state.phase !== 'play' ||
      !canAct ||
      selectedOwnUnits.length === 0 ||
      !hoveredHex
    ) {
      return null;
    }
    const [hx, hy] = hoveredHex;
    const enemy = state.units.find(
      (u) =>
        u.carriedBy === null &&
        u.owner !== state.currentFaction &&
        u.x === hx &&
        u.y === hy &&
        (detectionMap.get(u.id)?.level ?? 0) >= 1
    );
    if (!enemy) return null;
    const attacker =
      selectedOwnUnits.find((u) =>
        computeUnitTargets(state, u, visible, detectionMap).has(enemy.id)
      ) ?? selectedOwnUnits[0];
    const defSupply = enemy.owner >= 0 ? computeFactionLogistics(state, enemy.owner) : undefined;
    const preview = computeCombatPreview(
      state,
      attacker.id,
      enemy.id,
      viewerFaction,
      logistics,
      defSupply
    );
    const attackerName = getUnitModel(state, attacker).name;
    const defenderLabel =
      preview.detection === 2
        ? getUnitModel(state, enemy).name
        : `${UNIT_DEFS[enemy.type].name} [?]`;
    return { attackerName, defenderLabel, preview };
  }, [state, canAct, selectedOwnUnits, hoveredHex, visible, detectionMap, viewerFaction, logistics]);

  const roadPreviewPath = useMemo(() => {
    if (!roadTool || !hoveredHex || state.phase !== 'play') return null;
    return findRoadPath(
      state.tiles,
      state.width,
      state.height,
      roadTool.anchor,
      hoveredHex,
      roadTool.tier,
      state.currentFaction,
      state.roadEdges
    );
  }, [roadTool, hoveredHex, state.phase, state.tiles, state.width, state.height, state.currentFaction, state.roadEdges]);

  const roadPreviewNewSegments = useMemo(() => {
    if (!roadPreviewPath || !roadTool) return 0;
    let count = 0;
    for (let i = 1; i < roadPreviewPath.length; i++) {
      const [px, py] = roadPreviewPath[i - 1];
      const [rx, ry] = roadPreviewPath[i];
      if (getRoadEdgeTier(state.roadEdges, px, py, rx, ry) < roadTool.tier) count++;
    }
    return count;
  }, [roadPreviewPath, roadTool, state.roadEdges]);

  // LMB: selection (single, Shift+LMB multi-toggle, or committing road segment when roadTool is active)
  const handleHexLeftClick = (x: number, y: number, shiftKey = false) => {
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
        state.currentFaction,
        state.roadEdges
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

    const unitsHere = state.units.filter(
      (u) =>
        u.carriedBy === null &&
        u.x === x &&
        u.y === y &&
        (u.owner === viewerFaction || (detectionMap.get(u.id)?.level ?? 0) >= 1)
    );
    const unitHere = unitsHere[0];

    if (shiftKey) {
      if (unitHere && unitHere.owner === viewerFaction) {
        const ownUnitIds = new Set(
          state.units
            .filter((u) => u.carriedBy === null && u.owner === viewerFaction)
            .map((u) => u.id)
        );
        setSelectedUnitIds((prev) => {
          const ownPrev = prev.filter((id) => ownUnitIds.has(id));
          if (ownPrev.includes(unitHere.id)) {
            return ownPrev.filter((id) => id !== unitHere.id);
          }
          return [...ownPrev, unitHere.id];
        });
        setSelectedHex([x, y]);
      }
      return;
    }

    setSelectedHex([x, y]);
    if (unitsHere.length <= 1) {
      setSelectedUnitIds(unitHere ? [unitHere.id] : []);
      return;
    }
    // Multiple (friendly-stacked or visible) units on one hex: cycle selection on repeated clicks.
    const curIdx =
      selectedUnitIds.length === 1 ? unitsHere.findIndex((u) => u.id === selectedUnitIds[0]) : -1;
    const nextUnit = unitsHere[(curIdx + 1) % unitsHere.length];
    setSelectedUnitIds([nextUnit.id]);
  };

  const handleBoxSelect = (unitIds: number[], append: boolean) => {
    if (state.phase !== 'play') return;
    setContextMenu(null);
    const ownUnitIds = new Set(
      state.units
        .filter((u) => u.carriedBy === null && u.owner === viewerFaction)
        .map((u) => u.id)
    );
    const nextIds = append
      ? Array.from(
          new Set([
            ...selectedUnitIds.filter((id) => ownUnitIds.has(id)),
            ...unitIds,
          ])
        )
      : unitIds;
    setSelectedUnitIds(nextIds);
    if (nextIds.length > 0) {
      const first = state.units.find((u) => u.id === nextIds[0]);
      if (first) setSelectedHex([first.x, first.y]);
    }
  };

  // RMB: Move/Attack selected unit(s) OR open context build menu on empty hex (or cancel roadTool)
  const handleHexRightClick = (x: number, y: number, clientX: number, clientY: number) => {
    if (state.phase !== 'play') return;

    if (roadTool) {
      setRoadTool(null);
      return;
    }

    if (!canAct) return;

    const k = hexKey(x, y);
    if (selectedOwnUnits.length > 0) {
      const enemy = state.units.find(
        (u) =>
          u.carriedBy === null &&
          u.owner !== state.currentFaction &&
          u.x === x &&
          u.y === y &&
          (detectionMap.get(u.id)?.level ?? 0) >= 1
      );
      if (enemy && targets?.has(enemy.id)) {
        if (selectedOwnUnits.length === 1) {
          dispatch({ type: 'ATTACK_UNIT', attackerId: selectedOwnUnits[0].id, defenderId: enemy.id });
        } else {
          dispatch({
            type: 'GROUP_ATTACK',
            unitIds: selectedOwnUnits.map((u) => u.id),
            defenderId: enemy.id,
          });
        }
        setSelectedHex([x, y]);
        setContextMenu(null);
        return;
      }
      if (selectedOwnUnits.length === 1 && reachable?.has(k)) {
        const rem = reachable.get(k) ?? 0;
        dispatch({ type: 'MOVE_UNIT', unitId: selectedOwnUnits[0].id, x, y, remainingMv: rem });
        setSelectedHex([x, y]);
        setContextMenu(null);
        return;
      }
      if (selectedOwnUnits.length > 1) {
        const tile = state.tiles[y * state.width + x];
        if (tile && tile.terrain !== 0 && tile.terrain !== 6 && selectedOwnUnits.some((u) => u.mv > 0)) {
          dispatch({
            type: 'GROUP_MOVE',
            unitIds: selectedOwnUnits.map((u) => u.id),
            x,
            y,
          });
          setSelectedHex([x, y]);
          setContextMenu(null);
          return;
        }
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
      setSelectedUnitIds([]);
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
      if (
        parsed &&
        (parsed.version ?? 0) >= 11 &&
        (parsed.version ?? 0) <= STATE_VERSION &&
        Array.isArray(parsed.tiles)
      ) {
        setState(normalizeGameState(parsed));
        setSelectedHex(null);
        setSelectedUnitIds([]);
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
            <>
              <button
                type="button"
                onClick={() => setEconomyOpen(true)}
                className="px-3 py-1.5 text-xs font-medium rounded text-[#E08A3C] hover:bg-[#E08A3C]/10 transition-colors whitespace-nowrap shrink-0"
              >
                Экономика
              </button>
              <button
                type="button"
                onClick={() => setReservesOpen(true)}
                className="px-3 py-1.5 text-xs font-medium rounded text-[#E08A3C] hover:bg-[#E08A3C]/10 transition-colors whitespace-nowrap shrink-0"
              >
                Резервы
              </button>
              <button
                type="button"
                onClick={() => setDesignOpen(true)}
                className="px-3 py-1.5 text-xs font-medium rounded text-[#E08A3C] hover:bg-[#E08A3C]/10 transition-colors whitespace-nowrap shrink-0"
              >
                Проектирование
              </button>
              {state.lastBattleReport && (
                <button
                  type="button"
                  onClick={() => setBattleReportOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium rounded text-[#F87171] hover:bg-[#EF4444]/10 transition-colors whitespace-nowrap shrink-0"
                >
                  Последний бой
                </button>
              )}
            </>
          )}
        </nav>

        <div className="shrink-0 flex items-center gap-2">
          {state.phase === 'play' && state.config.debugLogEnabled && (() => {
            const entries = state.debugLog?.turnEntries ?? [];
            const anomCount = entries.reduce((s, e) => s + e.anomalies.length, 0);
            const hasCrit = entries.some((e) =>
              e.anomalies.some((a) => a.severity === 'critical')
            );
            return (
              <button
                type="button"
                onClick={() => setEconomyLogOpen(true)}
                className={`px-3 py-1.5 rounded border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  hasCrit
                    ? 'border-[#EF4444]/60 bg-[#EF4444]/10 text-[#F87171] hover:bg-[#EF4444]/20'
                    : anomCount > 0
                      ? 'border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[#F59E0B] hover:bg-[#F59E0B]/20'
                      : 'border-[#2A3441] bg-[#141A21] text-[#E6EDF3] hover:border-[#E08A3C]'
                }`}
              >
                {anomCount > 0 ? `Лог экономики · ${anomCount}` : 'Лог экономики'}
              </button>
            );
          })()}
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
            onOpenArtisanalAmmo={() => setArtisanalAmmoOpen(true)}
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
            canAct={canAct}
            visible={visible}
            logistics={logistics}
            selectedHex={selectedHex}
            selectedUnitIds={selectedUnitIds}
            reachable={reachable}
            targets={targets}
            moveArrows={moveArrows}
            roadPreviewPath={roadPreviewPath}
            disableBoxSelect={Boolean(roadTool)}
            focusHex={focusHex}
            onHexClick={handleHexLeftClick}
            onBoxSelect={handleBoxSelect}
            onHexRightClick={handleHexRightClick}
            onHexHover={handleHexHover}
            onAttachUnit={(unitId, hqId) =>
              dispatch({ type: 'ATTACH_UNIT', unitId, hqId })
            }
          />

          {hoveredCombat && (
            <CombatPreviewTooltip
              attackerName={hoveredCombat.attackerName}
              defenderLabel={hoveredCombat.defenderLabel}
              preview={hoveredCombat.preview}
            />
          )}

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
                              setSelectedUnitIds([]);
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
            selectedUnitIds={selectedUnitIds}
            viewerFaction={viewerFaction}
            canAct={canAct}
            logistics={logistics}
            economy={economy}
            visible={visible}
            buildMaterial={buildMaterial}
            onChangeBuildMaterial={setBuildMaterial}
            onSelectUnits={(ids, hex) => {
              setSelectedUnitIds(ids);
              if (hex) setSelectedHex(hex);
            }}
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
        <>
          <EconomyLedgerModal
            open={economyOpen}
            onClose={() => setEconomyOpen(false)}
            stockpile={state.stockpiles[viewerFaction]}
            privateStockpile={getPrivateStockpile(state, viewerFaction)}
            autoProcure={isAutoProcureEnabled(state, viewerFaction)}
            autoProcureEnergy={isAutoProcureEnergyEnabled(state, viewerFaction)}
            autoProcureLogistics={isAutoProcureLogisticsEnabled(state, viewerFaction)}
            autoTradeRules={getAutoTradeRules(state, viewerFaction)}
            canAct={canAct}
            onDispatch={dispatch}
            economy={economy}
            cities={state.cities.filter((c) => c.owner === viewerFaction)}
            villages={state.villages}
            cargoShipments={(state.cargoShipments ?? []).filter(
              (s) => s.faction === viewerFaction
            )}
            logistics={logistics}
            factionName={FACTION_NAMES[viewerFaction]}
            turn={state.turn}
          />

          <EconomyLogModal
            open={economyLogOpen}
            onClose={() => setEconomyLogOpen(false)}
            state={state}
            onDispatch={dispatch}
          />

          <ReservesPanel
            open={reservesOpen}
            onClose={() => setReservesOpen(false)}
            state={state}
            viewerFaction={viewerFaction}
            canAct={canAct}
            onDispatch={dispatch}
          />

          <ModelDesignPanel
            open={designOpen}
            onClose={() => setDesignOpen(false)}
            state={state}
            viewerFaction={viewerFaction}
            canAct={canAct}
            onDispatch={dispatch}
          />

          <BattleReportModal
            open={battleReportOpen}
            report={state.lastBattleReport ?? null}
            banditGangs={state.banditGangs}
            onClose={() => setBattleReportOpen(false)}
          />

          <ArtisanalAmmoModal
            open={artisanalAmmoOpen}
            onClose={() => setArtisanalAmmoOpen(false)}
            state={state}
            viewerFaction={viewerFaction}
            canAct={canAct}
            onDispatch={dispatch}
          />
        </>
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
