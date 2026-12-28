export interface AppConfig {
  port: number;
  host: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
    return value;
  };

  const port = Number(env.PORT ?? '8787');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  return {
    port,
    host: env.HOST?.trim() || '0.0.0.0',
    supabaseUrl: required('SUPABASE_URL').replace(/\/+$/, ''),
    supabaseServiceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),
  };
}
