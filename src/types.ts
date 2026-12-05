import type { App } from 'obsidian';
import type { DeviceCodeModal } from './ui/device-modal';
export type HashMap = Record<string, string | null>;
export type ByteMap = Record<string, ArrayBuffer>;
export type Bytes = ArrayBuffer | Uint8Array;
export interface Repository {
    owner: string;
    repo: string;
    key: string;
}
export interface SyncSettings {
    repoUrl: string;
    clientId: string;
    autoSync: boolean;
    debounceSeconds: number;
    intervalMinutes: number;
    tokenExpiresAt: number;
}
export interface Conflict {
    path: string;
    base: string | null;
    local: string | null;
    remote: string | null;
}
export interface SyncState {
    repoKey: string;
    files: HashMap;
    conflicts: Conflict[];
    lastSync: string;
    lastError: string;
}
export interface SavedData {
    settings: SyncSettings;
    state: SyncState;
    deviceId: string;
}
export interface SyncPlan {
    upload: string[];
    download: string[];
    removeLocal: string[];
    removeRemote: string[];
    conflicts: Conflict[];
}
export interface ContentPlan extends SyncPlan {
    equivalent: string[];
}
export interface LocalSnapshot {
    files: HashMap;
    bytes: ByteMap;
}
export interface RemoteSnapshot {
    head: string;
    treeSha: string;
    files: HashMap;
    modes?: Record<string, string>;
}
export interface AuthorizationSession {
    cancelled: boolean;
    modal: DeviceCodeModal | null;
}
export interface OAuthResponse {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    device_code?: string;
    user_code?: string;
    interval?: number;
    error?: string;
    error_description?: string;
    message?: string;
}
export interface RepositoryInfo {
    private: boolean;
    archived?: boolean;
    permissions?: {
        push?: boolean;
    };
}
export interface GitRef {
    object: {
        sha: string;
    };
}
export interface GitCommit {
    tree: {
        sha: string;
    };
}
export interface GitTreeEntry {
    path: string;
    type: string;
    mode: string;
    sha: string;
    size?: number;
}
export interface GitTree {
    truncated?: boolean;
    tree?: GitTreeEntry[];
}
export interface GitBlob {
    encoding: string;
    content: string;
    size: number;
    truncated?: boolean;
}
export interface CreatedObject {
    sha: string;
}
export interface TreeChange {
    path: string;
    mode: string;
    type: 'blob';
    sha: string | null;
}
export interface VersionManifest {
    id?: string;
    version?: string;
}
export interface DeliveryBase {
    files?: HashMap;
}
export interface ExpectedRead {
    ok: boolean;
    bytes?: ArrayBuffer | null;
}
export interface SecretStorageAccess {
    app: App;
    tokenAccessKey: string;
    tokenRefreshKey: string;
}
