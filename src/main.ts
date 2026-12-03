import { loadConfig, assertProductionSecrets } from './infrastructure/config';
import { buildContainer } from './infrastructure/container';
import { buildServer } from './adapters/in/web/server';
import { TRASH_RETENTION_DAYS } from './application/AdminService';

/**
 * Entrypoint: load config → wire the container (runs DB migrations/seed when a
 * database is configured) → build the server → listen. Graceful shutdown closes
 * the HTTP server and the DB pool.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  assertProductionSecrets(config); // fail closed on a missing/weak secret in prod
  const container = await buildContainer(config);
  const app = await buildServer({
    config,
    catalog: container.catalog,
    admin: container.admin,
    siteSettings: container.siteSettings,
    account: container.account,
    translation: container.translation,
    images: container.images,
  });

  app.log.info(
    { storage: container.usingDatabase ? 'postgres' : 'in-memory' },
    'catalog storage selected',
  );

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await container.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (err) {
    app.log.error(err);
    await container.close(); // drain the DB pool on a bind failure
    process.exit(1);
  }

  // Remove photos that no product uses: uploads from forms that were left after
  // an error, or replaced before saving. The one-day grace period keeps a photo
  // that an open form still shows.
  // The same sweep also empties the trash of products trashed more than
  // TRASH_RETENTION_DAYS ago (with their photos).
  const sweep = async (): Promise<void> => {
    try {
      const trashCutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      const purged = await container.admin.emptyTrash(trashCutoff);
      if (purged > 0) app.log.info({ purged }, 'deleted products trashed over the retention period');
      const removed = await container.admin.purgeUnusedImages(new Date(Date.now() - UNUSED_IMAGE_GRACE_MS));
      if (removed > 0) app.log.info({ removed }, 'removed unused images');
    } catch (err) {
      app.log.error({ err }, 'cleanup sweep failed');
    }
  };
  void sweep();
  setInterval(() => void sweep(), UNUSED_IMAGE_SWEEP_MS).unref();
}

const UNUSED_IMAGE_GRACE_MS = 24 * 60 * 60 * 1000;
const UNUSED_IMAGE_SWEEP_MS = 6 * 60 * 60 * 1000;

main().catch((err) => {
  // A rejection from buildContainer (e.g. DB unreachable) must log and exit
  // non-zero rather than becoming a silent unhandled rejection.
  console.error(err);
  process.exit(1);
});
