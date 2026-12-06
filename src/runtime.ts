import { Plugin, type TAbstractFile } from 'obsidian';
import type { SyncSettings, SyncState, SavedData, AuthorizationSession, Conflict } from './types';
import { DEFAULTS, initialState, hydrate } from './settings';
import { PLUGIN_ID } from './constants';
import { included } from './domain/paths';
import { StatusModal } from './ui/status-modal';
import { SyncSettingsTab } from './ui/settings-tab';
export abstract class SyncRuntime extends Plugin {
    settings: SyncSettings = { ...DEFAULTS };
    state: SyncState = initialState();
    deviceId = '';
    tokenAccessKey = '';
    tokenRefreshKey = '';
    busy = false;
    applying = false;
    authPending = false;
    dirty = false;
    stopped = false;
    authSession: AuthorizationSession | null = null;
    timer: number | null = null;
    periodic: number | null = null;
    statusEl: HTMLElement | null = null;
    saveChain?: Promise<void>;
    refreshPromise: Promise<string> | null = null;
    requestSequence = 0;
    backupCounter = 0;
    lastConflictNotice = 0;
    lastErrorNotice = 0;
    abstract sync(manual?: boolean): Promise<void>;
    abstract authorize(): Promise<void>;
    abstract disconnect(): Promise<void>;
    abstract cancelAuthorization(session?: AuthorizationSession | null, closeModal?: boolean): void;
    abstract resolveConflict(conflict: Conflict, choice: 'local' | 'remote'): Promise<void>;
    async initialize(): Promise<void> {
        const saved = hydrate(await this.loadData() as unknown, this.app.vault.configDir);
        this.settings = saved.settings;
        this.state = saved.state;
        this.deviceId = saved.deviceId;
        this.tokenAccessKey = `${PLUGIN_ID}-${this.deviceId}-access`;
        this.tokenRefreshKey = `${PLUGIN_ID}-${this.deviceId}-refresh`;
        this.stopped = false;
        this.statusEl = this.addStatusBarItem();
        this.updateStatus();
        this.addSettingTab(new SyncSettingsTab(this.app, this));
        this.addRibbonIcon('cloud', 'GitHub status', () => this.openStatus());
        this.addCommand({ id: 'sync-now', name: 'Sync with GitHub now', callback: () => { void this.sync(true); } });
        this.addCommand({ id: 'sync-status', name: 'Open GitHub status and conflicts', callback: () => this.openStatus() });
        const changed = (file: TAbstractFile, oldPath?: string): void => {
            if (!this.applying && (included(file.path, this.app.vault.configDir) || oldPath && included(oldPath, this.app.vault.configDir)))
                this.scheduleSync();
        };
        this.registerEvent(this.app.vault.on('create', changed));
        this.registerEvent(this.app.vault.on('modify', changed));
        this.registerEvent(this.app.vault.on('delete', changed));
        this.registerEvent(this.app.vault.on('rename', changed));
        // Observe the primary vault document once; popouts must not duplicate periodic scheduling.
        const primaryDocument = this.app.workspace.containerEl.ownerDocument;
        this.registerDomEvent(primaryDocument, 'visibilitychange', () => { if (!primaryDocument.hidden)
            this.scheduleSync(1500); });
        await this.persist();
        this.resetInterval();
        this.app.workspace.onLayoutReady(() => this.scheduleSync(5000));
    }
    stop(): void { this.stopped = true; this.cancelAuthorization(); if (this.timer)
        window.clearTimeout(this.timer); if (this.periodic)
        window.clearInterval(this.periodic); this.timer = null; this.periodic = null; }
    async persist(): Promise<void> {
        const snapshot = JSON.parse(JSON.stringify({ settings: this.settings, state: this.state, deviceId: this.deviceId })) as SavedData;
        this.saveChain = (this.saveChain || Promise.resolve()).catch(() => { }).then(() => this.saveData(snapshot));
        await this.saveChain;
    }
    hasToken(): boolean { return !!this.app.secretStorage?.getSecret(this.tokenAccessKey); }
    openStatus(): void { new StatusModal(this.app, this).open(); }
    updateStatus(): void { this.statusEl?.setText(`GitHub · ${this.busy ? 'syncing' : this.state.conflicts.length ? `${this.state.conflicts.length} conflicts` : this.state.lastError ? 'check error' : this.hasToken() ? this.settings.autoSync ? 'automatic' : 'paused' : 'not configured'}`); }
    statusText(): string {
        const sync = this.state.lastSync ? `Last sync: ${(Number.isNaN(Date.parse(this.state.lastSync)) ? this.state.lastSync : new Date(this.state.lastSync).toLocaleString())}.` : 'No sync has completed yet.';
        return `${this.settings.repoUrl || 'Repository not configured'} · main · ${this.busy ? 'Syncing. ' : ''}${sync}${this.state.conflicts.length ? ` ${this.state.conflicts.length} conflict(s).` : ''}${this.state.lastError ? ` Error: ${this.state.lastError}` : ''}`;
    }
    resetInterval(): void {
        if (this.periodic)
            window.clearInterval(this.periodic);
        this.periodic = null;
        if (!this.settings.autoSync && this.timer) {
            window.clearTimeout(this.timer);
            this.timer = null;
        }
        if (this.settings.autoSync)
            this.periodic = this.registerInterval(window.setInterval(() => { void this.sync(false); }, this.settings.intervalMinutes * 60000));
        this.updateStatus();
    }
    scheduleSync(delay = this.settings.debounceSeconds * 1000): void {
        if (this.stopped || !this.settings.autoSync || !this.settings.repoUrl || !this.hasToken())
            return;
        if (this.busy) {
            this.dirty = true;
            return;
        }
        if (this.timer)
            window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => { this.timer = null; void this.sync(false); }, delay);
    }
}
