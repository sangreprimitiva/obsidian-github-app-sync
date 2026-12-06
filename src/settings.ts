import type { SavedData, SyncSettings, SyncState } from './types';
import { hashes } from './domain/records';
import { included } from './domain/paths';
export const DEFAULTS: SyncSettings = { repoUrl: '', clientId: '', autoSync: true, debounceSeconds: 15, intervalMinutes: 5, tokenExpiresAt: 0 };
export function initialState(): SyncState { return { repoKey: '', files: {}, conflicts: [], lastSync: '', lastError: '' }; }
export function hydrate(value: unknown, configDir: string): SavedData {
    const saved = value && typeof value === 'object' ? value as Partial<SavedData> : {};
    const settings = { ...DEFAULTS, ...saved.settings };
    if (!Number.isInteger(settings.debounceSeconds) || settings.debounceSeconds < 5 || settings.debounceSeconds > 120)
        settings.debounceSeconds = 15;
    if (!Number.isInteger(settings.intervalMinutes) || settings.intervalMinutes < 1 || settings.intervalMinutes > 60)
        settings.intervalMinutes = 5;
    const state = { ...initialState(), ...saved.state };
    state.files = hashes(state.files);
    state.conflicts = Array.isArray(state.conflicts) ? state.conflicts.filter(conflict => included(conflict.path, configDir)) : [];
    const deviceId = /^[a-f0-9]{16}$/.test(saved.deviceId || '') ? saved.deviceId as string : Array.from(window.crypto.getRandomValues(new Uint8Array(8)), value => value.toString(16).padStart(2, '0')).join('');
    return { settings, state, deviceId };
}
