# AGENTS.md

## Project summary
- This repository is a **Next.js 16 + React 19 + TypeScript** frontend for the **merm8 API**.

## Key directories and ownership hints
- `app/`: UI, layout, and component work.
- `lib/`: API client code, hooks, and shared utilities.
- `tests/`: Node-based test files.
- `design/frontend-design-guidance.md`: Visual constraints and frontend design guidance.

## Core commands
From `package.json`:
- `npm run dev`
- `npm run build`
- `npm run start`
- `npm run lint`

## Architecture constraints
- This codebase is **frontend-only**.
- The API is remote and configurable via endpoint configuration; do not assume a local backend in this repo.

## Programmatic capability parity

- For each meaningful user-visible data read or domain action, provide a documented, typed, tested programmatic equivalent where appropriate. Share domain logic, validation, and authorization across callers. Do not weaken authorization, expose privileged operations outside existing authorization/trust boundaries, or add endpoints for presentation-only behavior. New features should demonstrate parity or document a concise rationale.
- This repository is a frontend for the remote merm8 API: keep domain requests in `lib/api.ts`; document browser-only endpoint preferences, diagram rendering, and export formatting as local responsibilities.

## Change management
- Keep changes **minimal and localized** to the task.
- Avoid broad refactors unless explicitly requested.

## Coding conventions
- Prefer function components and React hooks (`useCallback`, `useEffect`, `useRef`) over class-based patterns, and use explicit TypeScript interfaces/types for component props and API data shapes.
- Keep API integration logic centralized in `lib/api.ts`; avoid duplicating `fetch` request/response handling directly inside UI components.
- Preserve existing cancellation and race-safety patterns (for example, `AbortController` plus request-id guards) in hooks and page state flows.
- Reuse shared constants from `lib/constants.ts` and theme tokens from CSS variables and `lib/theme.ts` instead of introducing one-off values.
- Keep imports consistent with the `@/` alias in areas where that alias is already the established convention.
- Avoid introducing unnecessary dependencies when the current Next.js/React/TypeScript stack already provides the needed functionality.

## UI rules
- Treat `design/frontend-design-guidance.md` as the authoritative visual guidance for UI work.
- Reuse existing project color tokens and typography styles before introducing new visual tokens.
- Keep UI changes consistent with current panel, button, and text patterns defined in `app/globals.css`.
- Avoid introducing generic dashboard motifs or palette shifts that conflict with the design guidance document.
- For UI changes, include before/after validation notes and add screenshots when tooling is available.

## Validation
- For JavaScript or TypeScript changes, stage the intended diff and run `npm run fallow:audit -- --staged` using the lockfile-installed tool. Review new findings, fix or explain them, and report the verdict. If the audit cannot run, say so; do not suppress findings or substitute a global install. Keep running the normal tests and lint.
- Before opening or updating a PR, audit the entire proposed branch including committed changes. Set `TARGET_BRANCH` to the actual PR destination (e.g. `TARGET_BRANCH=main` only if that is the target), then run `git fetch --no-tags origin "refs/heads/$TARGET_BRANCH" && base="$(git merge-base HEAD FETCH_HEAD)" && npm run fallow:audit -- --base "$base"`. Review the actual verdict and introduced/worsened findings, not just the exit code or green advisory job. If the fetch, merge base, or audit cannot complete, report the blocker rather than declaring success. Keep the staged check before each commit; it does not replace the full-branch check.
- Fallow is pinned exactly to 3.59.1 in the npm lockfile. CI retains a 7-day validated, bounded report with exact comparison revisions. Valid findings remain advisory; tool, installation, comparison, malformed/degraded analysis, and artifact failures are CI errors. Open the report and address or explain new/worsened findings without weakening coverage.
- For `lib/api.ts` request-shaping logic changes, update or add tests in `tests/analyze-request.test.ts` (or an adjacent request-analysis test file).
- For UI-only changes, run `npm run lint` and perform manual interaction checks in dev mode.
- Keep change summaries concise and explicitly list what was validated and what was not run.
- In constrained or read-only environments, perform static analysis and clearly mark unexecuted checks.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
