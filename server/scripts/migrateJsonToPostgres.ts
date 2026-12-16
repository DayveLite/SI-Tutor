import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiCapability,
  AiUsageRecord,
  CapabilityModelAssignment,
  ClassroomRoom,
  OpenRouterModelSpec,
  PaymentTransaction,
  SubscriptionRecord,
} from '../../src/shared/types';
import {
  createPostgresPool,
  currentMonthKey,
  PostgresDataStore,
  runMigrations,
} from '../db';

interface LegacyJsonStore {
  rooms?: Record<string, ClassroomRoom>;
  subscriptions?: Record<string, SubscriptionRecord>;
  transactions?: PaymentTransaction[];
  monthlyLessonCounts?: Record<string, number>;
  aiRegistry?: OpenRouterModelSpec[];
  aiCapabilityRoutes?: Record<AiCapability, CapabilityModelAssignment>;
  aiUsageLogs?: AiUsageRecord[];
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL is required to migrate JSON data into PostgreSQL.');
    process.exit(1);
  }

  const inputPath = path.resolve(
    process.cwd(),
    process.argv[2] || path.join('data', 'si-tutor-store.json')
  );

  if (!fs.existsSync(inputPath)) {
    console.error(`Legacy JSON store file not found at ${inputPath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(inputPath, 'utf8');
  const legacy = JSON.parse(raw) as LegacyJsonStore;

  const pool = createPostgresPool(databaseUrl);
  await runMigrations(pool);
  const store = new PostgresDataStore(pool);

  let migratedRooms = 0;
  let migratedSubs = 0;
  let migratedTx = 0;
  let migratedLogs = 0;

  try {
    if (legacy.rooms) {
      for (const room of Object.values(legacy.rooms)) {
        await store.saveRoom({
          ...room,
          isPublic: room.isPublic ?? true,
        });
        migratedRooms += 1;
      }
    }

    if (legacy.subscriptions) {
      for (const sub of Object.values(legacy.subscriptions)) {
        if (sub?.userId) {
          await store.saveSubscription(sub);
          migratedSubs += 1;
        }
      }
    }

    if (Array.isArray(legacy.transactions)) {
      for (const tx of legacy.transactions) {
        if (tx?.reference) {
          await store.recordTransaction(tx);
          migratedTx += 1;
        }
      }
    }

    if (legacy.monthlyLessonCounts) {
      const monthKey = currentMonthKey();
      for (const [userId, count] of Object.entries(legacy.monthlyLessonCounts)) {
        const safeCount = Math.max(0, Math.round(Number(count) || 0));
        if (safeCount > 0) {
          await pool.query(
            `
            INSERT INTO user_monthly_usage (user_id, month_key, lessons_used, tokens_used, updated_at)
            VALUES ($1, $2, $3, 0, NOW())
            ON CONFLICT (user_id, month_key) DO UPDATE SET
              lessons_used = GREATEST(user_monthly_usage.lessons_used, EXCLUDED.lessons_used),
              updated_at = NOW()
            `,
            [userId, monthKey, safeCount]
          );
        }
      }
    }

    if (Array.isArray(legacy.aiRegistry) && legacy.aiRegistry.length > 0) {
      await store.saveAiRegistry(legacy.aiRegistry);
    }

    if (legacy.aiCapabilityRoutes) {
      await store.saveAiCapabilityRoutes(legacy.aiCapabilityRoutes);
    }

    if (Array.isArray(legacy.aiUsageLogs)) {
      for (const entry of legacy.aiUsageLogs) {
        await pool.query(
          `
          INSERT INTO ai_usage_logs (
            id, user_id, plan_id, capability, model_id, provider,
            prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd,
            latency_ms, status, fallback_used, error_code, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::timestamptz)
          ON CONFLICT (id) DO NOTHING
          `,
          [
            entry.id,
            entry.userId,
            entry.planId,
            entry.capability,
            entry.modelId,
            entry.provider,
            entry.promptTokens,
            entry.completionTokens,
            entry.totalTokens,
            entry.estimatedCostUsd,
            entry.latencyMs,
            entry.status,
            entry.fallbackUsed,
            entry.errorCode ?? null,
            entry.createdAt,
          ]
        );
        migratedLogs += 1;
      }
    }

    console.log(
      `Migration complete: ${migratedRooms} rooms, ${migratedSubs} subscriptions, ${migratedTx} transactions, ${migratedLogs} AI usage logs imported into PostgreSQL.`
    );
  } finally {
    await store.close();
  }
}

main().catch((err) => {
  console.error('JSON-to-PostgreSQL migration failed:', err);
  process.exit(1);
});
