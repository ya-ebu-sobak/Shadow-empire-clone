# План: Боевая система в стиле Shadow Empire

## Контекст и текущее состояние

Игра — React 19 + TypeScript + Vite, hex-4X. Боёвка сейчас минимальна:

- `src/game/types.ts` — `Unit { id, type, x, y, owner, hp(0..10), mv, attacked }`, `UnitType` = `inf|eng|tank|art|mech|atomic`.
- `src/game/constants.ts` — `UNIT_DEFS` (статические `mv/atk/def/range/popCost/fuelUpkeep/cost`), `TERRAIN_DEFENSE`, `TERRAIN_MOVE_COST`.
- `src/game/reducer.ts` — `ATTACK_UNIT` (формула `10*A/(A+F)`, множитель снабжения 0.55, город ×1.3, форпост ×1.25), `MOVE_UNIT`, `RECRUIT_UNIT`, `END_TURN` (потеря 1 HP вне снабжения, восстановление +2 HP в городе), `computeVisibility` (бинарный туман), `computeUnitReach`, `computeUnitTargets`.
- `src/game/logistics.ts` — `computeFactionLogistics` → `inSupply` (булев) и `efficiency` на гекс.
- `src/game/economy.ts` — абстрактный расход топлива юнитами (`UNIT_DEFS[u.type].fuelUpkeep * 2`), продовольствие городами.
- UI: `HexInspector` (карточка юнита + найм), `HexMapCanvas` (отрисовка юнитов + HP-бар), `App.tsx` (клики: ЛКМ выделить, ПКМ движение/атака).

`STATE_VERSION = 11`, сейв в `localStorage` с миграцией через `normalizeGameState`.

## Зафиксированные решения (согласовано)

1. **Проектирование — средняя глубина.** 6 существующих шасси + 2 новых (`recon`, `hq`). Слоты: «орудие» (калибр/тип), «броня» (мм), «мобильность/двигатель». Пехота — только уровни брони и вооружения (1–3). Статы считаются детерминированно из компонентов + **один** случайный разброс при проектировании. Модель накапливает полевой опыт, улучшающий ре-проектирование.
2. **Бой — соотношение + броня-множитель.** HP остаётся 0..10. Урон `10·Атк/(Атк+Защ)`. Броня режет только жёсткую атаку: `min(1, пробитие/броня)`. Мягкая атака бронёй не режется. Один случайный множитель ±15% к итогу.
3. **Снабжение:** топливо — при движении, боеприпасы — при атаке, еда — всегда (каждый ход). Юнит несёт запас ≈ 2 хода, чтобы не «умирать» сразу при обрыве логистики.
4. **Отступление:** физически на соседний гекс (предпочтительно от врага, без засады). Если некуда — стоит до потери морали/боеготовности; теряет → уничтожение.
5. **Разведданные — 3 уровня обнаружения:** не обнаружен / обнаружен (маркер без статов и точного числа) / опознан (точные статы и численность). Ниже порога — оценка «≥1 отряд».
6. **Боеприпасы — новый ресурс + завод** («Оружейный завод»).

## Целевая модель данных (`types.ts`)

```ts
export type UnitType =
  | 'inf' | 'eng' | 'tank' | 'art' | 'mech' | 'atomic'
  | 'recon'   // лёгкий развед-багги: высокая разведка, низкий бой, высокая мобильность
  | 'hq';     // штаб: командование + разведка, без атаки

export type DerivedResourceType = 'food' | 'fuel' | 'steel' | 'hitech' | 'ammo' | 'credits';

export type HexBuildingType = /* ...существующие... */ | 'ammo_plant';

export interface UnitModel {
  id: string;
  faction: number;
  chassis: UnitType;
  name: string;
  // слоты
  weaponTier: number;   // 1..5 (пехота 1..3)
  armorTier: number;    // 1..5 (пехота 1..3)
  mobilityTier: number; // 1..3
  // вычисленные статы (с учётом разброса)
  softAtk: number;
  hardAtk: number;
  penetration: number; // мм
  armor: number;       // мм
  softDef: number;
  hardDef: number;
  recon: number;
  concealment: number;
  mv: number;
  range: number;
  hpMax: number;        // 10
  softness: number;     // 0..1
  // снабжение/содержание
  popCost: number;
  foodPerTurn: number;
  fuelPerMove: number;
  ammoPerAttack: number;
  supplyCapacity: number; // ≈ 2 хода еды/топлива/боеприпасов
  // книга проектирования
  designRoll: number;    // последний случайный разброс (0.9..1.1)
  fieldXp: number;       // накопленный полевой опыт модели
  designVersion: number;
  cost: ResourceCost;    // цена производства одного юнита
}

export interface Unit {
  id: number;
  modelId: string;       // ссылка на UnitModel (вместо статики UNIT_DEFS)
  type: UnitType;        // шасси (для правил движения/механик)
  x: number; y: number; owner: number;
  hp: number;            // 0..hpMax
  mv: number;
  attacked: boolean;
  // новые статы
  morale: number;        // 0..100
  readiness: number;     // 0..100 (боеготовность)
  experience: number;    // 0..100 (ветеранство конкретного юнита)
  entrenchment: number;  // 0..cap(местность,тип)
  fuel: number;          // внутренний запас
  ammo: number;
  food: number;
}

export interface GameState {
  // ...существующее...
  models: UnitModel[];
  nextModelId: number;
}
```

Добавить в `GameAction`:
- `DESIGN_MODEL { chassis, weaponTier, armorTier, mobilityTier }`
- `REDESIGN_MODEL { modelId, weaponTier, armorTier, mobilityTier }`
- `RECRUIT_UNIT` меняется на `{ cityId, modelId }`.

## Формулы (`src/game/combat.ts` — новый модуль)

### Эффективность юнита
```
eff(u) = (0.5 + 0.5*morale/100) * (0.5 + 0.5*readiness/100) * (0.8 + 0.2*experience/100)
```

### Разрешение боя (атакующий A, защитник D)
```
s = softness(D)                                   // «мягкость» цели
softPart = A.softAtk * s
hardPart = A.hardAtk * (1-s) * min(1, A.penetration / max(1, D.armor))
A_eff = (softPart + hardPart)
        * eff(A) * cmdEff(A) * supplyMult(A)
        * reconAttackMult(A,D) * ambushMult(A) * rand(0.85..1.15)
D_eff = (D.softDef*s + D.hardDef*(1-s))
        * eff(D) * cmdEff(D) * supplyMult(D)
        * entrenchMult(D) * terrainMult(D) * fortMult(D) * ambushMult(D)
dmgToDef = max(1, round(10 * A_eff / (A_eff + D_eff)))
dmgToAtk = (у A в радиусе D.range и у D есть боеприпасы) ? round(6 * D_eff / (A_eff + D_eff)) : 0
```

Множители:
- `supplyMult(u)`: 1 при наличии еды/топлива/боеприпасов и снабжении; 0.55 вне снабжения (как сейчас).
- `reconAttackMult` (только атакующий): от 1 (разведка в гексе цели достаточна) до 0.5 (низкая разведка). **На оборону разведка не влияет.**
- `ambushMult`: защитник 1.5, атакующий 0.5 (только при засаде).
- `entrenchMult(D) = 1 + 0.1 * entrenchment`.
- `terrainMult(D)` — расширенный `TERRAIN_DEFENSE` + бонус руин/рек (см. ниже).
- `fortMult(D)` — город 1.3, форпост 1.25 (существующее).
- `cmdEff(u)` — командная эффективность (см. Штабы).
- `rand(0.85..1.15)` — единственный случайный множитель (через `createRng`/`Math.random`).

### Типы атаки/защиты
`softness` по шасси: inf=1.0, eng=1.0, art=0.9, tank=0.15, mech=0.5, atomic=0.5, recon=0.8, hq=0.9. Пехота «лучше обороняется» за счёт высокого `softDef` и лучшего окапывания.

### Окапывание
```
capEntrench(terrain, hasRuins, unitType):
  база: лес(2)=4, руины(есть ruins на гексе)=5, холмы(3)=3, горы(4)=2,
        равнины(1)=2, хребты(6)=2, пустыня(5)=1, ледник(7)=1, вода(0)=0
  множитель типа: inf=1.0, eng=0.8, art=0.5, tank/mech/recon/hq/atomic=0.25
рост: +1 за ход, если юнит не двигался и не атаковал; сброс в 0 при движении
```

### Разведка и обнаружение
```
reconRadius: recon=3, hq=4, inf/eng=1, tank/mech=1, art=0, atomic=0
reconScore(hex) = Σ recon своих юнитов (в радиусе + на гексе) + outpost + город
conceal(u, hex) = model.concealment * terrainConcealMult
  terrainConcealMult: лес/руины ↑, равнины/пустыня ↓
уровень обнаружения:
  reconScore < conceal             → 0 не обнаружен
  conceal ≤ reconScore < conceal*2 → 1 обнаружен (маркер, без статов и точного числа)
  reconScore ≥ conceal*2           → 2 опознан (статы + численность)
```

`computeVisibility` (бинарный туман местности) сохраняется как есть. Добавляется `computeDetection(state, viewerFaction): Map<unitId, 0|1|2>` для юнитов. Отрисовка врагов и набор целей используют `detection ≥ 1`.

### Засада
При `MOVE_UNIT` на гекс, где есть вражеский юнит с уровнем обнаружения 0 → триггер засады: бой с `ambushMult` (защитник 1.5, атакующий 0.5), затем обычное разрешение.

### Штабы (`hq`)
`cmdRadius = 6`. `cmdEff = clamp(1 - dist/6, 0.6, 1)` для юнита в радиусе живого штаба своей фракции; нет штаба → 0.7. Дополнительно штаб даёт бонус восстановления морали в радиусе.

### Снабжение (топливо/боеприпасы/еда)
- Движение: расход `fuelPerMove * (потраченные mv)` из внутреннего `fuel`; `fuel==0` → движение запрещено.
- Атака: расход `ammoPerAttack` из `ammo`; `ammo==0` → атака запрещена (или без ответного огня).
- Еда: `foodPerTurn` каждый ход из внутреннего `food`.
- `END_TURN`: если `inSupply` → пополнить `fuel/ammo/food` до `supplyCapacity`, списав со склада фракции (`food`, `fuel`, `ammo`). Если вне снабжения и запасы пусты → деградация `readiness`/`morale` и потеря HP (существующее поведение −1 HP).

### Мораль/боеготовность/опыт и отступление
- Каждый бой: потеря морали (≈ −5..−15, по урону) и боеготовности (атакующий −10, защитник −5). Восстановление: в городе/у штаба/в снабжении +N за ход.
- Опыт: юнит +N за бой/уничтожение (ветеранство → `experience`). Одновременно `modelId.fieldXp += N` (полевой опыт модели).
- Отступление: если после боя `hp ≤ 3` или `morale < 25` → отход на соседний свой/нейтральный гекс (предпочтительно от врага, без засады). Если некуда — стоит; при достижении `morale ≤ 0` или `readiness ≤ 0` → уничтожение.

## Боеприпасы как ресурс

- `DerivedResourceType 'ammo'` (Боеприпасы). Добавить в `DERIVED_RESOURCE_META`, `DERIVED_MARKET_PRICES`, стартовые склады `createStarterStockpile`, приватный рынок.
- Новое здание `HexBuildingType 'ammo_plant'` (Оружейный завод): потребляет сталь (8) + энергию, производит `ammo` (12/ход). `HEX_BUILDING_DEFS.ammo_plant` + `PRIVATE_POOL_BUILD_COST`.
- Производство боеприпасов прокинуть через `economy.ts` (как существующие перерабатывающие здания).

## Проектирование (`src/game/design.ts` — новый модуль)

Таблицы компонентов (числа — стартовые, тюнятся в `constants.ts`):

Шасси — базовые `softDef/hardDef/recon/concealment/mv/range/softness/popCost/foodPerTurn` (см. ниже). Слоты задают боевые статы:

Орудие (машины) / вооружение пехоты:
| tier | softAtk | hardAtk | penetration |
|---|---|---|---|
| 1 | 4 | 2 | 15 |
| 2 | 5 | 4 | 30 |
| 3 | 6 | 6 | 55 |
| 4 | 7 | 8 | 85 |
| 5 | 9 | 11 | 130 |

Броня:
| tier | armor мм | def бонус |
|---|---|---|
| 1 | 10 | 0 |
| 2 | 25 | +1 |
| 3 | 50 | +2 |
| 4 | 90 | +3 |
| 5 | 140 | +4 |

Пехота: вооружение 1..3 (стрелковое/тяжёлое/ПТ), броня 1..3 (без брони/бронежилет/экзоскелет) — те же строки 1..3.

Мобильность: tier 1..3 даёт `mv` бонус (+0/+1/+2) и задаёт `fuelPerMove`.

Разброс: `designRoll = 0.9 + rng()*0.2`; применяется к `softAtk/hardAtk/softDef/hardDef`.

`designModel` / `redesignModel`: считают статы, цену (`ResourceCost` от компонентов), создают/обновляют модель. Ре-проектирование той же модели с `fieldXp` получает бонус: `designRoll` смещается вверх (`min(1.1, 0.9 + (0.2 * (0.5 + fieldXp/200)))`) и/или скидку на цену.

Стартовые модели: `startGameState` создаёт по дефолтной модели (tier 1) на каждое шасси для каждой фракции; стартовые юниты ссылаются на них. Старый сейв мигрируется: `STATE_VERSION → 12`, в `normalizeGameState` создаём дефолтные модели и `modelId` для существующих юнитов (по `type`).

## Шасси (итоговая таблица стартовых значений)

| chassis | softness | softDef | hardDef | recon | concealment | mv | range | popCost | food/turn |
|---|---|---|---|---|---|---|---|---|---|
| inf | 1.0 | 4 | 3 | 1 | 3 | 2 | 1 | 500 | 2 |
| eng | 1.0 | 3 | 2 | 1 | 2 | 2 | 1 | 350 | 2 |
| tank | 0.15 | 3 | 5 | 1 | 1 | 4 | 1 | 300 | 2 |
| art | 0.9 | 1 | 1 | 0 | 1 | 2 | 2 | 300 | 2 |
| mech | 0.5 | 5 | 6 | 2 | 1 | 3 | 1 | 250 | 2 |
| atomic | 0.5 | 3 | 4 | 0 | 1 | 2 | 2 | 200 | 2 |
| recon | 0.8 | 2 | 2 | 5 | 2 | 5 | 1 | 200 | 1 |
| hq | 0.9 | 2 | 2 | 4 | 2 | 2 | 1 | 300 | 3 |

Числа — стартовые, выносятся в `constants.ts` и балансируются.

## Поэтапный список задач

### M1 — Модель данных и миграция
- `types.ts`: `UnitModel`, новые поля `Unit`, новые `UnitType` (`recon`,`hq`), `DerivedResourceType 'ammo'`, `HexBuildingType 'ammo_plant'`, `GameState.models/nextModelId`, новые `GameAction`.
- `constants.ts`: `STATE_VERSION = 12`, таблицы шасси/орудий/брони/мобильности, `TERRAIN_*` расширения (окапывание, маскировка), `UNIT_DEFS` остаётся как fallback для старых юнитов.
- `App.tsx` `normalizeGameState`: миграция старых сейвов (модели + `modelId`).
- `startGameState`/`createSetupState`: стартовые модели и юниты.

### M2 — Ядро боя (`combat.ts`)
- `resolveCombat(state, atk, def, opts)` с мягкой/жёсткой атакой, бронёй, множителями, случайным разбросом, ответным огнём.
- Переписать `ATTACK_UNIT` в `reducer.ts` на `resolveCombat` + расход боеприпасов.
- Обновить отображение статов в `HexInspector` (мягкая/жёсткая атака, пробитие, броня).

### M3 — Мораль/боеготовность/опыт + окапывание + отступление
- Логика деградации/восстановления морали и боеготовности, набор опыта юнитом и моделью.
- Окапывание (рост/сброс/кап) в `END_TURN`/`MOVE_UNIT`.
- Отступление на соседний гекс после боя; уничтожение при исчерпании морали/боеготовности.

### M4 — Снабжение и боеприпасы
- Внутренние запасы `fuel/ammo/food`, расходы (движение/атака/ход), пополнение через `inSupply` из склада.
- Ресурс `ammo` + здание `ammo_plant` + производство в `economy.ts` + рынок/склады.
- Убрать/заменить `fuelUpkeep` из `UNIT_DEFS`-логики в `economy.ts` на новую схему.

### M5 — Разведка, туман, засада
- `computeDetection` (3 уровня), `reconScore`, маскировка по местности.
- Отрисовка врагов по уровню обнаружения (`HexMapCanvas`), цели в `computeUnitTargets` — только `detection ≥ 1`.
- Штраф атаки при низкой разведке гекса; засада в `MOVE_UNIT`.

### M6 — Штабы
- Ходовой `hq`, командная эффективность `cmdEff` (дистанция), бонус восстановления морали; интеграция в формулы боя.

### M7 — Проектирование (`design.ts`)
- Таблицы компонентов, `designModel`/`redesignModel`, случайный разброс, полевой опыт → бонус ре-проектирования.
- `DESIGN_MODEL`/`REDESIGN_MODEL` в `reducer.ts`; найм `RECRUIT_UNIT { modelId }`.
- Экран проектирования (новый компонент `ModelDesignPanel`/модалка) + выбор модели при найме.

### M8 — UI, AI и валидация
- Карточка юнита (`HexInspector`): HP, мораль, боеготовность, опыт, окапывание, запас топлива/боеприпасов/еды, пробитие/броня.
- `HexMapCanvas`: индикаторы уровня обнаружения/засады.
- `runBasicAI`: найм по лучшей доступной модели (или дефолтной), простая логика `hq`.
- `npm run lint` (tsc --noEmit) и `npm run build` зелёные.

## Риски и открытые вопросы

- **Баланс чисел** (таблицы, множители, радиусы) — стартовые значения условны; вынесены в `constants.ts`, балансируются на плейтестах.
- **Миграция старых сейвов** — юниты без модели получают дефолтные модели; проверить, что игра не падает при загрузке сейва v11.
- **AI** — на старте ограниченно использует систему (дефолтные модели); глубокий AI-проектировщик вне объёма.
- **Множественные модели на тип** — в среднем объёме: одна модель на (фракция, шасси), итерация через ре-проектирование. Несколько конкурентных моделей — будущее расширение.
- **Боеприпасы для `atomic`** — спецбоезапас (уран) рассматривается как `ammo` с доп. требованием урана в цене; уточнить при балансировке.

## Валидация

1. `npm run lint` (tsc --noEmit) — без ошибок типов.
2. `npm run build` (vite build) — сборка проходит.
3. Ручной сценарий: создать модель → нанять → переместить (расход топлива) → атаковать (расход боеприпасов, мягкая/жёсткая атака, броня) → засада из леса невидимым развед-юнитом → отступление при потере морали → снабжение отрывается (деградация) → штаб даёт командный бонус.
4. Загрузка сейва v11 → миграция в v12 без ошибок.
