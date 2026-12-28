const backendUrl = (process.env.EXPO_PUBLIC_BACKEND_URL ?? '').trim().replace(/\/+$/, '');
const supabaseUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const supabaseAnonKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();

export const config = {
  backendUrl,
  supabaseUrl,
  supabaseAnonKey,
  isConfigured: Boolean(backendUrl && supabaseUrl && supabaseAnonKey),
  missing: [
    !backendUrl && 'EXPO_PUBLIC_BACKEND_URL',
    !supabaseUrl && 'EXPO_PUBLIC_SUPABASE_URL',
    !supabaseAnonKey && 'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  ].filter((name): name is string => Boolean(name)),
};

export function getWsUrl(): string {
  if (!backendUrl) return '';
  return `${backendUrl.replace(/^http/i, 'ws')}/ws`;
}
