/**
 * Optional, generic HTTPS auto-sync client for Gym Tracker.
 * Sync credentials are stored strictly in a separate localStorage key so
 * exported backup JSON files never contain sync URLs or secret tokens.
 */

import { serializeBackup, parseAndValidateBackup } from './backup.js';

export const SYNC_STORAGE_KEY = 'gym_tracker_sync_config_v1';
export const SYNC_RETRY_BACKOFF_MS = 10 * 60 * 1000;

export function createDefaultSyncConfig() {
  return {
    enabled: false,
    url: '',
    token: '',
    lastSyncedAt: null,
    lastSyncError: null,
    pendingSync: false,
    nextRetryAfter: null
  };
}

export function loadSyncConfig(storage = globalThis.localStorage) {
  if (!storage) return createDefaultSyncConfig();
  try {
    const raw = storage.getItem(SYNC_STORAGE_KEY);
    if (!raw) return createDefaultSyncConfig();
    const parsed = JSON.parse(raw);
    return {
      ...createDefaultSyncConfig(),
      ...parsed
    };
  } catch {
    return createDefaultSyncConfig();
  }
}

export function saveSyncConfig(config, storage = globalThis.localStorage) {
  if (!storage) return;
  storage.setItem(SYNC_STORAGE_KEY, JSON.stringify({ ...createDefaultSyncConfig(), ...config }));
}

export function isSyncConfigured(config) {
  if (!config || !config.enabled) return false;
  const url = typeof config.url === 'string' ? config.url.trim() : '';
  const token = typeof config.token === 'string' ? config.token.trim() : '';
  return /^https?:\/\/.+/.test(url) && token.length > 0;
}

export function detectAuthMode(url) {
  try {
    const parsed = new URL(String(url || '').trim());
    if (parsed.hostname === 'script.google.com') {
      return 'apps_script';
    }
  } catch {
    // Fall through to standard bearer mode
  }
  return 'bearer';
}

export function buildSyncRequest(config, method = 'POST', bodyJson = null) {
  const url = String(config?.url || '').trim();
  const token = String(config?.token || '').trim();
  const upperMethod = String(method || 'POST').toUpperCase();
  const mode = detectAuthMode(url);

  if (mode === 'apps_script') {
    if (upperMethod === 'GET') {
      const sep = url.includes('?') ? '&' : '?';
      return {
        url: `${url}${sep}token=${encodeURIComponent(token)}`,
        options: {
          method: 'GET',
          headers: {}
        }
      };
    }
    return {
      url,
      options: {
        method: upperMethod,
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify({
          token,
          backup: bodyJson ? JSON.parse(bodyJson) : null
        })
      }
    };
  }

  const headers = {
    Authorization: `Bearer ${token}`
  };
  const options = {
    method: upperMethod,
    headers
  };
  if (upperMethod !== 'GET' && bodyJson !== null) {
    headers['Content-Type'] = 'application/json';
    options.body = bodyJson;
  }
  return { url, options };
}

export function markSyncPending(config) {
  if (!isSyncConfigured(config)) {
    return { ...createDefaultSyncConfig(), ...(config || {}), pendingSync: false };
  }
  return {
    ...createDefaultSyncConfig(),
    ...config,
    pendingSync: true
  };
}

export function clearSyncBackoff(config) {
  return {
    ...createDefaultSyncConfig(),
    ...(config || {}),
    nextRetryAfter: null
  };
}

export function shouldFlushPendingSync(config, isOnline = true, nowMs = Date.now()) {
  if (!isSyncConfigured(config) || !config.pendingSync || !isOnline) {
    return false;
  }
  if (Number.isFinite(config.nextRetryAfter) && nowMs < config.nextRetryAfter) {
    return false;
  }
  return true;
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs = 8000) {
  if (typeof AbortController === 'undefined' || !timeoutMs) {
    return fetchImpl(url, options);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function pushSyncBackup(state, config, opts = {}) {
  const {
    fetchImpl = globalThis.fetch,
    nowIso = new Date().toISOString(),
    timeoutMs = 8000
  } = opts;

  if (!isSyncConfigured(config)) {
    return { ok: false, error: 'Sync is not configured.', nextConfig: config, nextState: state };
  }

  const parsedNow = Date.parse(nowIso);
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
  const bodyJson = serializeBackup(state, nowIso);
  const { url, options } = buildSyncRequest(config, 'POST', bodyJson);

  try {
    const resp = await fetchWithTimeout(fetchImpl, url, options, timeoutMs);
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const error = `Sync failed (HTTP ${resp.status})${errText ? `: ${errText.slice(0, 120)}` : ''}`;
      return {
        ok: false,
        error,
        nextConfig: {
          ...config,
          lastSyncError: error,
          pendingSync: true,
          nextRetryAfter: nowMs + SYNC_RETRY_BACKOFF_MS
        },
        nextState: state
      };
    }

    return {
      ok: true,
      syncedAt: nowIso,
      nextConfig: {
        ...config,
        lastSyncedAt: nowIso,
        lastSyncError: null,
        pendingSync: false,
        nextRetryAfter: null
      },
      nextState: {
        ...state,
        lastBackupAt: nowIso
      }
    };
  } catch (err) {
    const error = err?.name === 'AbortError'
      ? 'Sync timed out (endpoint unreachable)'
      : (err?.message || 'Network error');
    return {
      ok: false,
      error,
      nextConfig: {
        ...config,
        lastSyncError: error,
        pendingSync: true,
        nextRetryAfter: nowMs + SYNC_RETRY_BACKOFF_MS
      },
      nextState: state
    };
  }
}

export async function pullSyncBackup(config, opts = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = opts;

  if (!isSyncConfigured(config)) {
    return { ok: false, error: 'Sync is not configured.' };
  }

  const { url, options } = buildSyncRequest(config, 'GET');

  try {
    const resp = await fetchWithTimeout(fetchImpl, url, options, timeoutMs);
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: false,
        error: `Fetch failed (HTTP ${resp.status})${errText ? `: ${errText.slice(0, 120)}` : ''}`
      };
    }
    const text = await resp.text();
    const parsed = parseAndValidateBackup(text);
    if (!parsed.valid) {
      return { ok: false, error: `Invalid remote backup: ${parsed.errors.join(' ')}` };
    }
    return {
      ok: true,
      state: parsed.state,
      summary: parsed.summary
    };
  } catch (err) {
    const error = err?.name === 'AbortError'
      ? 'Fetch timed out (endpoint unreachable)'
      : (err?.message || 'Network error');
    return { ok: false, error };
  }
}
