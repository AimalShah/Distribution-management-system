# AM-Enterprise — Distribution Management System (DMS)

A multi-tenant Distribution Management System for running distribution businesses: product catalog, batch-tracked FEFO inventory, supplier purchases, customer sales invoices, partial payments, returns with store credit, customer ledgers & WhatsApp-ready statements, analytics, and role-based team permissions.

## Tech Stack

- **Monorepo:** pnpm workspaces + Turborepo
- **Frontend (`apps/web`):** React 19, TypeScript, Vite 6, React Router 7, Tailwind CSS 4, SWR, Recharts / Chart.js, Radix UI (`@dms/ui`)
- **Backend (`apps/server`):** Node.js, Express 4, TypeScript (bundled with esbuild for production), Better Auth, Pino structured logging, Puppeteer (server-side A4 PDFs), optional Sentry
- **Database (`packages/db`):** PostgreSQL 16 (Neon Serverless Postgres in production) + Prisma ORM
- **Testing & QA:** Vitest (API & UI unit/integration tests), Playwright (`pnpm qa` end-to-end scenarios), Oxlint

## Repository Layout

```text
.
├── apps/
│   ├── server/          # Express API, Better Auth, PDF rendering, business services
│   └── web/             # Vite React SPA
├── packages/
│   ├── db/              # Prisma schema, migrations, client, and seed scripts
│   ├── shared/          # Shared Zod schemas, types, and money/domain helpers
│   ├── ui/              # Shared React UI component library
│   ├── config-typescript/
│   └── devtools/
├── docs/
│   ├── DEPLOYMENT.md    # Production deployment, Chromium/PDF setup, release checks
│   ├── BACKUPS.md       # Neon PITR and pg_dump backup/restore procedures
│   ├── USER_MANUAL.md   # Plain-language client guide for every module
│   └── adr/             # Architecture Decision Records
├── scripts/
│   ├── backup-db.sh     # Timestamped gzipped pg_dump backup script with retention
│   └── qa/              # Playwright E2E QA suite (`pnpm qa`)
└── .github/workflows/   # CI (lint, typecheck, unit tests, Playwright E2E)
```

## Prerequisites

- **Node.js** 20+ (CI uses Node 24)
- **pnpm** 12 (`corepack enable` or `npm i -g pnpm`)
- **PostgreSQL 16** running locally (or a Neon development branch)
- **Chromium / Google Chrome** (optional locally; required for server-side PDF rendering and Playwright E2E)

## Local Setup

1. **Install dependencies:**

   ```sh
   pnpm install
   ```

2. **Configure environment variables:**

   Copy `.env.example` to `.env` at the repository root and update `DATABASE_URL` / `DATABASE_URL_UNPOOLED` for your local PostgreSQL instance:

   ```sh
   cp .env.example .env
   ```

   Key local variables (see [`.env.example`](.env.example) for the full list):
   - `DATABASE_URL` / `DATABASE_URL_UNPOOLED` — PostgreSQL connection strings
   - `BETTER_AUTH_SECRET` — random 32+ character string (`openssl rand -base64 32`)
   - `BETTER_AUTH_URL` — `http://localhost:4000`
   - `TRUSTED_ORIGINS` — `http://localhost:5173`
   - `REQUIRE_EMAIL_VERIFICATION` — set `"false"` for local dev without Resend
   - `PUPPETEER_EXECUTABLE_PATH` — optional path to Chrome/Chromium if not auto-detected
   - `SENTRY_DSN` / `VITE_SENTRY_DSN` — optional Sentry error tracking (disabled when unset)

3. **Apply migrations and seed the local database:**

   ```sh
   pnpm db:migrate:deploy
   pnpm db:seed:owner    # Creates local dev owner (owner@test.com / admin123)
   # Or `pnpm db:seed` for full sample data
   ```

4. **Start the development servers:**

   ```sh
   pnpm dev
   ```

   - Web app: `http://localhost:5173`
   - API server: `http://localhost:4000` (health check: `http://localhost:4000/api/health`)

## Common Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Run API (`tsx watch`) and web (`vite`) in parallel via Turborepo |
| `pnpm build` | Generate Prisma client, bundle `@dms/server` to `dist/index.mjs`, and build `@dms/web` |
| `pnpm --filter @dms/server start` | Run the compiled API bundle with `node dist/index.mjs` |
| `pnpm lint` | Run workspace lint tasks and Oxlint |
| `pnpm typecheck` | Run TypeScript typechecking across all workspaces |
| `pnpm test` | Run Vitest suites across all workspaces |
| `pnpm qa` | Run Playwright end-to-end scenarios (requires API on `:4000` and web on `:5173`) |
| `pnpm db:migrate` | Create and apply a new Prisma migration in development |
| `pnpm db:migrate:deploy` | Apply committed Prisma migrations |
| `pnpm db:seed:owner` | Provision the initial owner account and company |

## Documentation

- **Deployment & Operations:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- **Backups & Recovery:** [docs/BACKUPS.md](docs/BACKUPS.md)
- **Client User Manual:** [docs/USER_MANUAL.md](docs/USER_MANUAL.md)
- **Domain Glossary:** [CONTEXT.md](CONTEXT.md) and [GLOSSARY.md](GLOSSARY.md)
