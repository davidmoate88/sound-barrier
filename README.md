# sound-barrier

Noise assessment tool — 3D equipment/barrier modelling, BS 4142 rating
assessment, and audit-ready technical reports. Part of the ENGcore product
suite (Hono + Cloudflare Workers + D1 + React 19 SPA), identity `soundBarrier`
(division `engineering`, mark position 6), domain `sound.engcore.co.uk`.

## Prerequisites

- Node.js `>=22.13.0`

## Quick start

```bash
npm install
npm run dev          # vite dev server
npm run build        # client + worker build
npx wrangler dev      # run the built worker locally against local D1
```

## Layout

- `src/client/` — the React SPA. `SoundBarrierApp.tsx` is the four-step tool
  shell (linked geometry → source & propagation → rating assessment →
  technical report); `PlanWorkspace.tsx` is the drawing/canvas workflow
  (import a detail + site drawing, calibrate scale, place 3D sources/walls/
  receptors); `study.ts` holds the study snapshot shape and defaults.
- `src/worker/` — the Hono API (`/api/*`). `routes/studies.ts` + `db/studies.ts`
  are the saved-study CRUD (raw D1 prepared statements, no ORM).
  `middleware/session.ts` gates routes on a resolved ENGcore identity.
- `migrations/` — plain SQL, applied via `wrangler d1 migrations apply DB`
  (`npm run db:migrate:local` / `db:migrate:remote`), not drizzle-kit.

## Auth

Session resolution goes through `@engcore/auth-client`'s
`resolveSessionFromRequest`, against the `ENGCORE_AUTH` service binding to the
shared `engcore-auth` Worker (see `wrangler.jsonc`). Sign-in is a redirect to
`https://auth.engcore.co.uk/api/auth/signin?callbackUrl=...`; the session
cookie is scoped to `.engcore.co.uk`, so it's only visible once this Worker
is live on its `sound.engcore.co.uk` custom domain — not on the default
`*.workers.dev` origin.

## Useful commands

- `npm run typecheck` — `tsc --noEmit` across the app/worker/node tsconfigs
- `npm run deploy` — build + `wrangler deploy`
- `npm run db:migrate:new` / `db:migrate:local` / `db:migrate:remote`
