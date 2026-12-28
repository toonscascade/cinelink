import type { DeviceSummary, HistoryItem } from '@cinelink/protocol';
import { config } from './config';
import { supabase } from './supabase';

export interface PairingStatusResponse {
  status: 'pending' | 'claimed' | 'expired';
  expiresAt: string;
  device: { id: string; name: string } | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type AuthOption = 'required' | 'none' | { token: string };

interface ApiOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  auth?: AuthOption;
}

export async function getAccessToken(): Promise<string> {
  if (!supabase) throw new ApiError(0, 'NOT_CONFIGURED', 'App is not configured.');
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new ApiError(401, 'UNAUTHORIZED', 'You are signed out. Sign in again.');
  return data.session.access_token;
}

export async function apiRequest<T>(path: string, options: ApiOptions = {}): Promise<T> {
  if (!config.backendUrl) throw new ApiError(0, 'NOT_CONFIGURED', 'Backend URL is not configured.');

  const headers: Record<string, string> = { Accept: 'application/json' };
  const auth = options.auth ?? 'required';
  if (auth === 'required') {
    headers.Authorization = `Bearer ${await getAccessToken()}`;
  } else if (auth !== 'none') {
    headers.Authorization = `Bearer ${auth.token}`;
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(`${config.backendUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new ApiError(0, 'TIMEOUT', 'The server took too long to respond.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 204) return undefined as T;

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const body = payload as { error?: string; message?: string } | null;
    throw new ApiError(
      response.status,
      body?.error ?? 'REQUEST_FAILED',
      body?.message ?? `Request failed (${response.status}).`,
    );
  }
  return payload as T;
}

export async function fetchDevices(): Promise<DeviceSummary[]> {
  const data = await apiRequest<{ devices: DeviceSummary[] }>('/api/devices');
  return data.devices;
}

export async function claimPairing(code: string): Promise<{ id: string; name: string }> {
  const data = await apiRequest<{ device: { id: string; name: string } }>('/api/pair/claim', {
    method: 'POST',
    body: { code },
  });
  return data.device;
}

export async function unpairDevice(deviceId: string): Promise<void> {
  await apiRequest<void>(`/api/devices/${deviceId}`, { method: 'DELETE' });
}

export async function fetchHistory(): Promise<HistoryItem[]> {
  const data = await apiRequest<{ items: HistoryItem[] }>('/api/history?limit=50');
  return data.items;
}

export async function removeHistoryItem(historyId: string): Promise<void> {
  await apiRequest<void>(`/api/history/${historyId}`, { method: 'DELETE' });
}
