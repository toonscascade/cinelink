import { createClient } from '@supabase/supabase-js';
import { loadConfig } from './config';
import { buildServer } from './server';
import { createSupabaseStore } from './supabase-store';

async function main(): Promise<void> {
  const config = loadConfig();
  const supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const app = await buildServer({
    store: createSupabaseStore(supabase),
    verifyUserToken: async (token) => {
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data.user) return null;
      return data.user.id;
    },
  });

  await app.listen({ port: config.port, host: config.host });

  const shutdown = (signal: string) => {
    app.log.info({ signal }, 'Shutting down');
    app.close().then(
      () => process.exit(0),
      (error) => {
        app.log.error({ err: error }, 'Shutdown failed');
        process.exit(1);
      },
    );
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
