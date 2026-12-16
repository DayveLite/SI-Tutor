# SI-Tutor Production Deployment Guide (Vercel + EthioDeploy + PostgreSQL)

This guide covers deploying **SI-Tutor** in a split production architecture:
- **Frontend (React + Vite SPA):** Vercel (`vercel.json`)
- **Backend (Express + WebSockets `/ws`):** EthioDeploy persistent container (`Dockerfile`, `ethiodeploy.yaml`) — *never* deploy `server.ts` as a Vercel serverless function.
- **Database:** EthioDeploy Managed PostgreSQL (`DATABASE_URL`)
- **Authentication:** Firebase Authentication + Firebase Admin SDK
- **AI Gateway:** OpenRouter (`OPENROUTER_API_KEY`)
- **Payments:** Paystack (`PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_WEBHOOK_SECRET`)

---

## 1. GitHub Branch & Push Preparation

Because this workspace runs outside a pre-initialized local `.git` repository, push cleanly to `https://github.com/DayveLite/SI-Tutor` on a dedicated branch:

```bash
git init
git remote add origin https://github.com/DayveLite/SI-Tutor.git
git fetch origin
git checkout -b production-hardening
git add .
git status   # Confirm no .env, service-account JSON, or data/*.json secrets are staged
git commit -m "Harden SI-Tutor for production: Firebase Auth, PostgreSQL, RBAC, Paystack, Vercel & EthioDeploy"
git push -u origin production-hardening
```

Create a Pull Request into `main` on GitHub after reviewing changes.

---

## 2. EthioDeploy Managed PostgreSQL Setup

1. In the **EthioDeploy** dashboard, provision a **PostgreSQL 16** database (or attach the `si-tutor-postgres` database defined in `ethiodeploy.yaml`).
2. Copy the connection string into `DATABASE_URL`, for example:
   ```
   postgresql://si_tutor_user:<password>@<postgres-host>:5432/si_tutor?sslmode=require
   ```
3. Run schema migrations before or during release:
   ```bash
   npm run migrate
   ```
   This applies `server/migrations/001_initial_schema.sql` inside a PostgreSQL transaction and records the applied version in `schema_migrations`.
4. *(Optional)* If migrating existing development records from `data/si-tutor-store.json`:
   ```bash
   DATABASE_URL="postgresql://..." npm run migrate:json
   ```

---

## 3. EthioDeploy Backend Deployment

Deploy the repository root using `Dockerfile` and `ethiodeploy.yaml` as a **persistent single/multi-instance Docker web service** listening on port `3000` with WebSockets enabled on `/ws`.

### Required EthioDeploy Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes | `3000` |
| `FRONTEND_URL` | Yes | Canonical Vercel domain, e.g. `https://si-tutor.vercel.app` (used for CORS, WS origin check, Paystack callback) |
| `APP_URL` | Yes | Same canonical frontend URL (`https://si-tutor.vercel.app`) |
| `ALLOWED_ORIGINS` | Optional | Comma-separated extra allowed origins (e.g., custom domain) |
| `DATABASE_URL` | Yes | Managed PostgreSQL connection URI |
| `DATABASE_SSL` | Yes | `true` for managed PostgreSQL |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Optional | Set `true` if using a CA-verified cert; `false` for standard managed self-signed certs |
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID |
| `FIREBASE_CLIENT_EMAIL` | Yes | Firebase service account `client_email` |
| `FIREBASE_PRIVATE_KEY` | Yes | Service account `private_key` (preserve `\n` escapes when pasting) |
| `SI_TUTOR_ADMIN_EMAILS` | Recommended | Comma-separated verified emails allowed to access `/api/ai/gateway/config` (empty = fail-closed, all admin writes denied) |
| `OPENROUTER_API_KEY` | Yes | OpenRouter secret key (`https://openrouter.ai/api/v1`) |
| `OPENROUTER_HTTP_REFERER` | Optional | Your Vercel frontend URL |
| `OPENROUTER_APP_TITLE` | Optional | `SI-Tutor` |
| `PAYSTACK_SECRET_KEY` | Yes | Paystack live/test secret key (`sk_live_...`) |
| `PAYSTACK_PUBLIC_KEY` | Yes | Paystack live/test public key (`pk_live_...`) |
| `PAYSTACK_WEBHOOK_SECRET` | Yes | Secret used for HMAC-SHA512 `x-paystack-signature` verification (usually your Paystack secret key) |

### Post-Deploy Verification on EthioDeploy

```bash
curl https://<your-backend-domain>/api/health
```
Expected HTTP `200` response:
```json
{
  "status": "ok",
  "storage": "postgres",
  "databaseConnected": true,
  "firebaseAdminReady": true
}
```

---

## 4. Vercel Frontend Deployment

1. Import `DayveLite/SI-Tutor` into **Vercel**.
2. Framework preset: **Vite** (`vercel.json` is already configured with `vite build` -> `dist` and SPA rewrites).
3. Configure **only public `VITE_*` variables** in Vercel Project Settings -> Environment Variables (never add `OPENROUTER_API_KEY`, `PAYSTACK_SECRET_KEY`, `FIREBASE_PRIVATE_KEY`, or `DATABASE_URL` on Vercel):

| Variable | Example Value |
| --- | --- |
| `VITE_API_BASE_URL` | `https://<your-backend-domain>` (no trailing slash) |
| `VITE_WS_BASE_URL` | `wss://<your-backend-domain>/ws` |
| `VITE_FIREBASE_API_KEY` | Firebase Web API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | `<project>.firebaseapp.com` |
| `VITE_FIREBASE_PROJECT_ID` | `<project-id>` |
| `VITE_FIREBASE_STORAGE_BUCKET` | `<project>.appspot.com` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `<sender-id>` |
| `VITE_FIREBASE_APP_ID` | `<app-id>` |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | *(Optional)* |

4. Deploy Vercel, then add your exact `https://<your-vercel-domain>` to **Firebase Authentication -> Settings -> Authorized domains** so Google Sign-In works in production.

---

## 5. Paystack Live Webhook Configuration

In the Paystack Dashboard (**Settings -> API Keys & Webhooks**):
- **Live Webhook URL:**
  ```
  https://<your-ethiodeploy-domain>/api/payments/webhook
  ```
- **Live Callback URL:**
  ```
  https://<your-vercel-domain>
  ```

The backend verifies `x-paystack-signature` against raw request bytes using HMAC-SHA512, validates NGN amount & currency against server plan definitions, and deduplicates deliveries in PostgreSQL `processed_webhooks`.

---

## 6. Post-Deployment Smoke Checklist

1. Open `https://<your-vercel-domain>` -> verify `/` loads without console or CORS errors.
2. Click **Sign In** -> test Google Sign-In and Email/Password authentication; verify `PUT /api/profile` persists across page refresh.
3. Open **Live Classrooms** -> confirm public catalog omits private `inviteCode`s; create a private classroom, copy invite code, join from a second account, and draw simultaneously on the live WebSocket whiteboard.
4. Test **Billing & Plans** -> initiate Paystack checkout (`pro_monthly`), complete test/live charge, confirm callback verification & webhook update unlock Pro entitlements.
5. Sign in with an account in `SI_TUTOR_ADMIN_EMAILS` -> open **AI Gateway** -> confirm model routing edits succeed (`200`), and non-admin accounts receive `403`.
