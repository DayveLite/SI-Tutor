# SI-Tutor — Interactive AI Classroom, Whiteboard & Teaching Platform

SI-Tutor is a real-time AI teaching platform built for **all learners** — secondary & university students, educators, working professionals, developers, entrepreneurs, certification candidates, and lifelong learners.

## Core Capabilities

- **Adaptive AI Teaching Orchestration**: Multi-step structured lessons generated from topics, courses, or study documents (`server/aiOrchestrator.ts` & `src/utils/orchestrator.ts`) with mid-lesson interruptions, comprehension checks, and exact resumption.
- **Centralized OpenRouter AI Gateway**: Multi-provider model registry with capability-aware routing (`tutoring`, `reasoning`, `document_understanding`, `course_generation`, `assessments`), provider fallbacks, token/cost logging, and per-plan quotas.
- **Real-Time Collaborative Whiteboard & Classroom**: Persistent Express + WebSocket (`ws`) server synchronizing Konva canvas strokes, LaTeX math equations, diagrams, function plots, shared cursors, polls, raised hands, live chat, attendance logs, board snapshots, session replay, and PDF/PNG export.
- **Paystack Subscriptions & Entitlements**: Backend-verified Paystack checkout, raw-body HMAC-SHA512 webhook deduplication, NGN amount/currency enforcement, plan upgrades/downgrades, and cancellation handling.
- **Production Split Architecture**:
  - **Frontend**: React + TypeScript + Tailwind CSS on **Vercel** (`vercel.json`)
  - **Backend**: Persistent Node.js Express + WebSocket service on **EthioDeploy** (`Dockerfile`, `ethiodeploy.yaml`)
  - **Database**: Managed **PostgreSQL** (`server/migrations/001_initial_schema.sql`, `server/db.ts`)
  - **Auth**: **Firebase Authentication** + backend **Firebase Admin SDK** verification (`server/auth.ts`)

---

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure credentials (when `DATABASE_URL` is omitted in `NODE_ENV=development`, an in-memory store is used; set `DATABASE_URL` to test against PostgreSQL locally).
3. Run database migrations (when `DATABASE_URL` is set):
   ```bash
   npm run migrate
   ```
4. Start the full-stack dev server (Express + Vite + WebSocket on port `3000`):
   ```bash
   npm run dev
   ```

---

## Build, Verification & Testing

- **Type-check**: `npm run lint`
- **Automated security, payment, AI gateway, and PostgreSQL tests**: `npm test`
- **Production build** (outputs frontend `dist/` and bundled backend `dist/server.mjs`): `npm run build`
- **Run production server**: `NODE_ENV=production npm start`

For full production deployment instructions on **Vercel** and **EthioDeploy**, see [`DEPLOYMENT_GUIDE.md`](./DEPLOYMENT_GUIDE.md).
Deployment configuration updated.
