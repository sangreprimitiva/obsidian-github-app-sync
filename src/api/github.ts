import { requestUrl, base64ToArrayBuffer } from 'obsidian';
import { API, MAX_FILE_BYTES, MAX_TOTAL_BYTES } from '../constants';
import { AuthenticatedSync } from '../auth/device-flow';
import { SyncError } from '../domain/errors';
import { hashes } from '../domain/records';
import { safePath, excluded, included, validatePortablePaths } from '../domain/paths';
import { blobSha } from '../domain/bytes';
import type { Repository, RemoteSnapshot, GitRef, GitCommit, GitTree, GitBlob } from '../types';
export abstract class GitHubSync extends AuthenticatedSync {
    async api<T>(method: string, path: string, body?: unknown): Promise<T> {
        if (this.stopped)
            throw new Error('The plugin was unloaded; synchronization stopped.');
        const token = await this.accessToken();
        // Bypass cached mutable refs before comparing with the sync base.
        this.requestSequence = (this.requestSequence || 0) + 1;
        const requestPath = method === 'GET' ? `${path}${path.includes('?') ? '&' : '?'}_github_app_sync=${Date.now()}-${this.requestSequence}` : path;
        const response = await requestUrl({ url: `${API}${requestPath}`, method, throw: false,
            headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(method === 'GET' ? { 'Cache-Control': 'no-cache' } : {}) },
            ...(body === undefined ? {} : { contentType: 'application/json', body: JSON.stringify(body) }) });
        if (response.status >= 400) {
            const data = (response.json || {}) as {
                message?: string;
            };
            const label = response.status === 401 ? 'Authorization expired or was revoked' : response.status === 403 ? 'Insufficient permissions, main branch rules, or API rate limit' : response.status === 404 ? 'Repository, file, or main branch is inaccessible; check the URL, App installation, and permissions' : data.message || `HTTP ${response.status}`;
            const error = new SyncError(`${label} (HTTP ${response.status}).`);
            error.status = response.status;
            error.retryable = (response.status === 409 || response.status === 422) && /fast.forward|reference update|sha.*match/i.test(data.message || '');
            throw error;
        }
        return response.json as T;
    }
    repoPath(repo: Repository): string { return `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`; }
    async remoteSnapshot(repo: Repository): Promise<RemoteSnapshot> {
        const root = this.repoPath(repo), ref = await this.api<GitRef>('GET', `${root}/git/ref/heads/main`), head = ref.object.sha;
        const commit = await this.api<GitCommit>('GET', `${root}/git/commits/${head}`), tree = await this.api<GitTree>('GET', `${root}/git/trees/${commit.tree.sha}?recursive=1`);
        if (tree.truncated)
            throw new Error('The remote tree is truncated. No changes were applied.');
        const files = hashes(), modes = hashes<string>(), names = new Set();
        let total = 0;
        for (const entry of tree.tree || []) {
            if (entry.type === 'tree' || excluded(entry.path, this.app.vault.configDir))
                continue;
            if (!safePath(entry.path))
                throw new Error(`Incompatible or unsafe remote path: ${entry.path}`);
            if (!included(entry.path, this.app.vault.configDir))
                continue;
            if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode))
                throw new Error(`Unsupported symlink, submodule, or file: ${entry.path}`);
            const folded = entry.path.normalize('NFC').toLowerCase();
            if (names.has(folded))
                throw new Error(`Remote filenames are incompatible with Windows: ${entry.path}`);
            names.add(folded);
            total += entry.size || 0;
            if ((entry.size || 0) > MAX_FILE_BYTES || total > MAX_TOTAL_BYTES)
                throw new Error('The vault exceeds the limit of 50 MiB per file or 100 MiB in total.');
            files[entry.path] = entry.sha;
            modes[entry.path] = entry.mode;
        }
        validatePortablePaths(Object.keys(files));
        return { head, treeSha: commit.tree.sha, files, modes };
    }
    async downloadBlob(repo: Repository, sha: string, path: string): Promise<ArrayBuffer> {
        const blob = await this.api<GitBlob>('GET', `${this.repoPath(repo)}/git/blobs/${sha}`);
        if (blob.encoding !== 'base64' || blob.truncated || blob.size > MAX_FILE_BYTES)
            throw new Error(`Incomplete or oversized download: ${path}`);
        const bytes = base64ToArrayBuffer(blob.content.replace(/\s/g, ''));
        if (bytes.byteLength > MAX_FILE_BYTES || await blobSha(bytes) !== sha)
            throw new Error(`Unexpected hash or size when downloading ${path}.`);
        return bytes;
    }
}
