# AGENTS.md

Instructions for AI coding agents working in this repository.

## Project

A browser-based, turn-based hex strategy game inspired by Shadow Empire. The client is built with React, TypeScript and Vite.

## Commands

- Install dependencies: `npm install`
- Start development server: `npm run dev`
- Type-check: `npm run lint` (runs `tsc --noEmit`)
- Production build: `npm run build`

There is currently no test script in `package.json`. Do not claim tests were run when they were not.

## Project layout

- `src/App.tsx` — main application and high-level UI.
- `src/components/` — interface components and dialogs.
- `src/game/types.ts` — game-state and domain types.
- `src/game/constants.ts` — game constants and balance values.
- `src/game/reducer.ts` — game actions, state transitions and turn progression.
- `src/game/economy.ts` — economic simulation; large and central module.
- `src/game/planetGen.ts` — map/planet and starting-state generation.
- `src/game/combat.ts`, `movement.ts`, `logistics.ts`, `reserves.ts`, `raiders.ts`, `design.ts` — supporting game systems.
- `src/game/hexMath.ts` — hex-grid calculations.

Read the relevant types and existing call paths before changing a system. Prefer extending established patterns over introducing parallel systems.

## Working rules

1. Make the smallest change that fully solves the requested task. Avoid unrelated cleanup, broad refactors and speculative features.
2. Do not change gameplay balance, add resources/currencies, or redesign mechanics unless the user explicitly asks for it.
3. Preserve existing save/state shapes and compatibility where possible. If a state-shape change is necessary, trace initialization, loading, reducer updates and UI consumers.
4. Before editing, trace the full data flow for the affected mechanic, including player and AI paths. Do not assume two paths share implementation.
5. For economy changes, account for every credit transfer and every stockpile change. Distinguish transfers between holders from money creation and destruction; never describe a debit as a money sink until its destination has been traced.
6. Treat conservation of money as a core design preference: ordinary actions such as recruitment, training, construction and refitting should transfer credits to workers, suppliers or other holders rather than silently destroy them. Any intentional money sink must be explicit, justified and approved by the user.
7. Resource production does not automatically create credits. Credits should enter a holder's balance through a defined payment, sale, tax, transfer or explicit monetary mechanism.
8. Village trading is a proposed design direction, not an assumed existing feature. If implementing it, define who funds village purchases, what goods they demand, and limits on their budgets/demand; avoid unlimited buyers that turn arbitrary surplus into unlimited credits.
9. Keep the UI consistent with the existing visual language and avoid unnecessary new controls or panels.
10. Do not add dependencies without a clear need and user approval.

## Verification and delivery

- Run `npm run lint` after TypeScript changes.
- Run `npm run build` after changes that affect application code or bundling.
- If a command cannot be run, say so clearly and do not imply it passed.
- Summarize changed files, behavior changes, and verification results in the final response.
- For substantial work, use a focused branch and open a pull request against `main`; do not merge it unless the user explicitly asks.
