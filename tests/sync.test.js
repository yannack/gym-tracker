import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SYNC_STORAGE_KEY,
  SYNC_RETRY_BACKOFF_MS,
  createDefaultSyncConfig,
  loadSyncConfig,
  saveSyncConfig,
  isSyncConfigured,
  detectAuthMode,
  buildSyncRequest,
  markSyncPending,
  clearSyncBackoff,
  shouldFlushPendingSync,
  pushSyncBackup,
  pullSyncBackup
} from '../src/js/sync.js';
import { createInitialState, upsertTodayLog } from '../src/js/state.js';
import { serializeBackup } from '../src/js/backup.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('sync config persists separately from workout state so exported backups never leak sync secrets', () => {
  const storage = createMemoryStorage();
  const initial = loadSyncConfig(storage);
  assert.deepEqual(initial, createDefaultSyncConfig());
  assert.equal(isSyncConfigured(initial), false);

  const saved = {
    ...initial,
    enabled: true,
    url: 'https://sync.example.test/sync',
    token: 'super-secret-token-xyz'
  };
  saveSyncConfig(saved, storage);

  assert.ok(storage.getItem(SYNC_STORAGE_KEY));
  const reloaded = loadSyncConfig(storage);
  assert.equal(reloaded.enabled, true);
  assert.equal(reloaded.url, 'https://sync.example.test/sync');
  assert.equal(reloaded.token, 'super-secret-token-xyz');
  assert.equal(isSyncConfigured(reloaded), true);

  // Serialized workout state backup must never contain the sync token or URL
  const state = upsertTodayLog(createInitialState(), '2026-12-20', 'ex-press', { weightLb: 40, sets: 3, reps: 10 });
  const backupJson = serializeBackup(state, '2026-12-20T12:00:00Z');
  assert.equal(backupJson.includes('super-secret-token-xyz'), false);
  assert.equal(backupJson.includes('sync.example.test'), false);
});

test('isSyncConfigured rejects disabled, blank, or non-HTTP(S) URLs', () => {
  assert.equal(isSyncConfigured({ enabled: false, url: 'https://a.test/sync', token: 'tok' }), false);
  assert.equal(isSyncConfigured({ enabled: true, url: '', token: 'tok' }), false);
  assert.equal(isSyncConfigured({ enabled: true, url: 'https://a.test/sync', token: '' }), false);
  assert.equal(isSyncConfigured({ enabled: true, url: 'ftp://a.test/sync', token: 'tok' }), false);
  assert.equal(isSyncConfigured({ enabled: true, url: 'https://a.test/sync', token: 'tok' }), true);
  assert.equal(isSyncConfigured({ enabled: true, url: 'http://localhost:8080/sync', token: 'tok' }), true);
});

test('detectAuthMode and buildSyncRequest use Bearer header for standard servers and preflight-free envelope for Google Apps Script', () => {
  assert.equal(detectAuthMode('https://sync.example.test/sync'), 'bearer');
  assert.equal(detectAuthMode('https://script.google.com/macros/s/AKfycb123/exec'), 'apps_script');

  const body = JSON.stringify({ format: 'gym-tracker-backup', backupVersion: 1, state: { logs: [] } });

  const stdPost = buildSyncRequest(
    { enabled: true, url: 'https://sync.example.test/sync', token: 'tok-123' },
    'POST',
    body
  );
  assert.equal(stdPost.url, 'https://sync.example.test/sync');
  assert.equal(stdPost.options.method, 'POST');
  assert.equal(stdPost.options.headers.Authorization, 'Bearer tok-123');
  assert.equal(stdPost.options.headers['Content-Type'], 'application/json');
  assert.equal(stdPost.options.body, body);

  const gasPost = buildSyncRequest(
    { enabled: true, url: 'https://script.google.com/macros/s/AKfycb123/exec', token: 'tok-gas' },
    'POST',
    body
  );
  assert.equal(gasPost.url, 'https://script.google.com/macros/s/AKfycb123/exec');
  assert.equal(gasPost.options.headers.Authorization, undefined);
  assert.equal(gasPost.options.headers['Content-Type'], 'text/plain;charset=utf-8');
  const envelope = JSON.parse(gasPost.options.body);
  assert.equal(envelope.token, 'tok-gas');
  assert.equal(envelope.backup.format, 'gym-tracker-backup');

  const gasGet = buildSyncRequest(
    { enabled: true, url: 'https://script.google.com/macros/s/AKfycb123/exec', token: 'tok+gas' },
    'GET'
  );
  assert.equal(gasGet.url, 'https://script.google.com/macros/s/AKfycb123/exec?token=tok%2Bgas');
  assert.equal(gasGet.options.headers.Authorization, undefined);
});

test('markSyncPending and shouldFlushPendingSync track dirty state across offline periods', () => {
  const unconfigured = createDefaultSyncConfig();
  assert.equal(markSyncPending(unconfigured).pendingSync, false);

  const configured = { ...unconfigured, enabled: true, url: 'https://sync.example.test/sync', token: 'tok' };
  const dirty = markSyncPending(configured);
  assert.equal(dirty.pendingSync, true);
  assert.equal(shouldFlushPendingSync(dirty, true), true);
  assert.equal(shouldFlushPendingSync(dirty, false), false);
  assert.equal(shouldFlushPendingSync({ ...dirty, pendingSync: false }, true), false);
});

test('pushSyncBackup updates lastSyncedAt/lastBackupAt and clears pendingSync on HTTP 200', async () => {
  const state = upsertTodayLog(createInitialState(), '2026-12-20', 'ex-press', { weightLb: 40, sets: 3, reps: 10 });
  const config = {
    ...createDefaultSyncConfig(),
    enabled: true,
    url: 'https://sync.example.test/sync',
    token: 'tok-ok',
    pendingSync: true,
    lastSyncError: 'previous offline error'
  };

  let captured = null;
  const mockFetch = async (url, options) => {
    captured = { url, options };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ status: 'ok' })
    };
  };

  const nowIso = '2026-12-20T18:30:00.000Z';
  const res = await pushSyncBackup(state, config, { fetchImpl: mockFetch, nowIso });

  assert.equal(res.ok, true);
  assert.equal(captured.url, 'https://sync.example.test/sync');
  assert.equal(captured.options.headers.Authorization, 'Bearer tok-ok');
  const sentPayload = JSON.parse(captured.options.body);
  assert.equal(sentPayload.format, 'gym-tracker-backup');
  assert.equal(sentPayload.state.logs.length, 1);

  assert.equal(res.nextConfig.lastSyncedAt, nowIso);
  assert.equal(res.nextConfig.lastSyncError, null);
  assert.equal(res.nextConfig.pendingSync, false);
  assert.equal(res.nextState.lastBackupAt, nowIso);
});

test('pushSyncBackup preserves pendingSync=true, sets 10m backoff on failure, and allows bypass on network change or manual sync', async () => {
  const state = createInitialState();
  const config = {
    ...createDefaultSyncConfig(),
    enabled: true,
    url: 'https://sync.example.test/sync',
    token: 'wrong-tok',
    pendingSync: true
  };

  const t0 = Date.parse('2026-12-20T18:00:00.000Z');
  const netFailFetch = async () => {
    throw new Error('Failed to fetch');
  };
  const netRes = await pushSyncBackup(state, config, {
    fetchImpl: netFailFetch,
    nowIso: new Date(t0).toISOString()
  });
  assert.equal(netRes.ok, false);
  assert.equal(netRes.nextConfig.pendingSync, true);
  assert.ok(netRes.nextConfig.lastSyncError.includes('Failed to fetch'));
  assert.equal(SYNC_RETRY_BACKOFF_MS, 10 * 60 * 1000);
  assert.equal(netRes.nextConfig.nextRetryAfter, t0 + SYNC_RETRY_BACKOFF_MS);

  // During the 10-minute off-VPN backoff window, automatic flush is suppressed
  assert.equal(shouldFlushPendingSync(netRes.nextConfig, true, t0 + 30_000), false);
  assert.equal(shouldFlushPendingSync(netRes.nextConfig, true, t0 + SYNC_RETRY_BACKOFF_MS - 1), false);
  // Once backoff expires, automatic flush is allowed again
  assert.equal(shouldFlushPendingSync(netRes.nextConfig, true, t0 + SYNC_RETRY_BACKOFF_MS), true);
  // Network interface change (e.g., VPN connected) clears backoff so sync runs immediately
  const afterVpnConnect = clearSyncBackoff(netRes.nextConfig);
  assert.equal(afterVpnConnect.nextRetryAfter, null);
  assert.equal(shouldFlushPendingSync(afterVpnConnect, true, t0 + 5_000), true);

  const unauthFetch = async () => ({
    ok: false,
    status: 401,
    text: async () => JSON.stringify({ error: 'Unauthorized' })
  });
  const unauthRes = await pushSyncBackup(state, config, {
    fetchImpl: unauthFetch,
    nowIso: new Date(t0).toISOString()
  });
  assert.equal(unauthRes.ok, false);
  assert.equal(unauthRes.nextConfig.pendingSync, true);
  assert.equal(unauthRes.nextConfig.nextRetryAfter, t0 + SYNC_RETRY_BACKOFF_MS);
  assert.ok(unauthRes.nextConfig.lastSyncError.includes('401'));
});

test('pullSyncBackup validates remote backup payload and rejects malformed or missing backups', async () => {
  const remoteState = upsertTodayLog(
    createInitialState(),
    '2026-12-19',
    'ex-row',
    { weightLb: 55, sets: 3, reps: 12 },
    '2026-12-19T18:00:00.000Z'
  );
  const remoteJson = serializeBackup(remoteState, '2026-12-19T18:05:00.000Z');
  const config = {
    ...createDefaultSyncConfig(),
    enabled: true,
    url: 'https://sync.example.test/sync',
    token: 'tok-pull'
  };

  const okFetch = async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer tok-pull');
    return { ok: true, status: 200, text: async () => remoteJson };
  };
  const okRes = await pullSyncBackup(config, { fetchImpl: okFetch });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.summary.logCount, 1);
  assert.equal(okRes.state.logs[0].exerciseId, 'ex-row');

  const notFoundFetch = async () => ({ ok: false, status: 404, text: async () => '{"error":"No backup"}' });
  const missingRes = await pullSyncBackup(config, { fetchImpl: notFoundFetch });
  assert.equal(missingRes.ok, false);
  assert.ok(missingRes.error.includes('404'));

  const badJsonFetch = async () => ({ ok: true, status: 200, text: async () => '{"corrupt": true}' });
  const badRes = await pullSyncBackup(config, { fetchImpl: badJsonFetch });
  assert.equal(badRes.ok, false);
  assert.ok(badRes.error.length > 0);
});
