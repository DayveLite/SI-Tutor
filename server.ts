import 'dotenv/config';
import { createAppServer } from './server/createApp';
import { initializeFirebaseAdmin } from './server/auth';
import { initializeDataStore } from './server/db';

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  const adminApp = initializeFirebaseAdmin();
  if (isProd && !adminApp) {
    throw new Error(
      'Firebase Admin SDK failed to initialize in production. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY.'
    );
  }

  const store = await initializeDataStore();
  const { server, wss } = await createAppServer({
    store,
    attachFrontend: true,
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `SI-Tutor server listening on http://0.0.0.0:${PORT} (env=${process.env.NODE_ENV || 'development'}, db=${store.kind})`
    );
  });

  let shuttingDown = false;
  async function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down SI-Tutor server gracefully...`);
    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
    process.exit(0);
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
