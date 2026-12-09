'use client';
import { useSyncExternalStore } from 'react';

/**
 * Bật/tắt kiểm định chéo (peer-review) cho /api/interpret.
 * Lựa chọn lưu ở localStorage và dùng chung cho mọi khung giải đọc (kể cả tab khác).
 * Chưa chọn → không gửi gì, server dùng AI_REVIEW_MODE; nút hiển thị theo mặc định của server.
 */
const KEY = 'ziwei.peerReview';
const listeners = new Set<() => void>();
let server: { enabled: boolean; locked: boolean } | null = null;
let fetching = false;

function stored(): boolean | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === '1' ? true : v === '0' ? false : null;
  } catch {
    return null;
  }
}
const emit = () => listeners.forEach(l => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) listener(); };
  window.addEventListener('storage', onStorage);
  if (!fetching) {
    fetching = true;
    fetch('/api/interpret', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) { server = { enabled: d.review !== 'off', locked: !!d.locked }; emit(); } })
      .catch(() => { fetching = false; });
  }
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

// Snapshot must be a stable primitive for useSyncExternalStore.
const snapshot = () => `${stored()}|${server?.enabled ?? ''}|${server?.locked ?? ''}`;

/** Value to send with a request: undefined = let the server decide. */
export function peerReviewChoice(): boolean | undefined {
  if (server?.locked) return undefined;
  return stored() ?? undefined;
}

export function usePeerReview() {
  const snap = useSyncExternalStore(subscribe, snapshot, () => 'null||');
  const [pref, serverEnabled, locked] = snap.split('|');
  const enabled = locked === 'true' ? serverEnabled === 'true' : pref === 'null' ? serverEnabled === 'true' : pref === 'true';
  return {
    enabled,
    locked: locked === 'true',
    toggle() {
      try { localStorage.setItem(KEY, enabled ? '0' : '1'); } catch { /* private mode: không lưu được */ }
      emit();
    },
  };
}
