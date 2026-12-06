import { Notice, arrayBufferToBase64 } from 'obsidian';
import { ContentSync } from './content';
import { PLUGIN_ID } from '../constants';
import { hashes, own, required } from '../domain/records';
import { parseRepo, included, validatePortablePaths, configurationPath } from '../domain/paths';
import { pause, message, stamp, raceError, retryable, requestFailure } from '../domain/errors';
import type { Conflict, RepositoryInfo, CreatedObject, GitRef, TreeChange, DeliveryBase, VersionManifest } from '../types';
export class SyncEngine extends ContentSync {
    async sync(manual = false): Promise<void> {
        if (this.busy) {
            this.dirty = true;
            if (manual)
                new Notice('Synchronization is running; another pass will follow.');
            return;
        }
        if (this.stopped || !this.settings.repoUrl || !this.hasToken()) {
            if (manual)
                new Notice('Configure the repository and authorize this device.');
            return;
        }
        if (this.timer) {
            window.clearTimeout(this.timer);
            this.timer = null;
        }
        this.busy = true;
        this.dirty = false;
        this.updateStatus();
        try {
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    await this.syncOnce();
                    break;
                }
                catch (e) {
                    if (!retryable(e) || attempt === 2)
                        throw e;
                    await pause(500 * (attempt + 1));
                }
            }
            this.state.lastSync = stamp();
            this.state.lastError = '';
            await this.persist();
            if (manual)
                new Notice(this.state.conflicts.length ? `Sync finished with ${this.state.conflicts.length} conflict(s). Open the status dialog.` : 'Vault synchronized with main.');
            else if (this.state.conflicts.length && Date.now() - (this.lastConflictNotice || 0) > 300000) {
                new Notice(`GitHub: ${this.state.conflicts.length} conflict(s) need attention.`);
                this.lastConflictNotice = Date.now();
            }
        }
        catch (e) {
            this.state.lastError = message(e);
            await this.persist();
            if (manual || Date.now() - (this.lastErrorNotice || 0) > 300000) {
                new Notice(`GitHub App Sync: ${this.state.lastError}`, 10000);
                this.lastErrorNotice = Date.now();
            }
        }
        finally {
            this.busy = false;
            this.updateStatus();
            if (this.dirty)
                this.scheduleSync();
        }
    }
    async syncOnce(): Promise<void> {
        const repo = parseRepo(this.settings.repoUrl);
        if (this.state.repoKey && this.state.repoKey !== repo.key)
            throw new Error('This device has synchronized with another repository. Use a fresh vault copy to change repositories.');
        const info = await this.api<RepositoryInfo>('GET', this.repoPath(repo));
        if (!info.private)
            throw new Error('The repository must be private to protect the vault files.');
        if (info.archived || info.permissions?.push === false)
            throw new Error('The repository is archived or the account does not have write access.');
        let remote = await this.remoteSnapshot(repo);
        const local = await this.localSnapshot();
        const base = this.state.repoKey === repo.key ? hashes(this.state.files) : hashes();
        if (!this.state.repoKey) {
            // Bootstrap baselines follow the active configuration directory allowlist.
            const seedPath = `${this.app.vault.configDir}/plugins/${PLUGIN_ID}/delivery-base.json`;
            if (await this.app.vault.adapter.exists(seedPath)) {
                const seed = JSON.parse(new TextDecoder().decode(await this.app.vault.adapter.readBinary(seedPath))) as DeliveryBase;
                for (const [path, sha] of Object.entries(seed.files || {})) {
                    if (included(path, this.app.vault.configDir) && own(local.files, path) === sha && own(remote.files, path))
                        base[path] = sha;
                }
            }
            for (const manifestPath of Object.keys(local.files).filter(path => /^plugins\/[^/]+\/manifest\.json$/.test(configurationPath(path, this.app.vault.configDir) ?? '') && own(remote.files, path))) {
                try {
                    const installed = JSON.parse(new TextDecoder().decode(required(local.bytes, manifestPath))) as VersionManifest;
                    const published = JSON.parse(new TextDecoder().decode(await this.downloadBlob(repo, required(remote.files, manifestPath) as string, manifestPath))) as VersionManifest;
                    const parseVersion = (value: string | undefined): number[] | null => /^\d+\.\d+\.\d+$/.test(value || '') ? (value || '').split('.').map(Number) : null;
                    const a = parseVersion(installed.version), b = parseVersion(published.version);
                    if (!a || !b || installed.id !== published.id)
                        continue;
                    const index = a.findIndex((value, i) => value !== b[i]);
                    if (index < 0)
                        continue;
                    const prefix = manifestPath.slice(0, -'manifest.json'.length);
                    for (const path of Object.keys(local.files).filter(path => path.startsWith(prefix) && included(path, this.app.vault.configDir) && own(remote.files, path))) {
                        base[path] = (a[index] || 0) > (b[index] || 0) ? own(remote.files, path) : own(local.files, path);
                    }
                }
                catch (error) {
                    if (requestFailure(error) || this.stopped)
                        throw error;
                }
            }
        }
        const cache = new Map<string, ArrayBuffer>();
        const plan = await this.contentPlan(repo, base, local, remote, cache);
        validatePortablePaths([...new Set([...Object.keys(local.files), ...Object.keys(remote.files)])]);
        this.state.repoKey = repo.key;
        this.state.files = base; // Preserve confirmed progress if a later download fails.
        for (const path of plan.equivalent) {
            const sha = own(remote.files, path);
            if (sha)
                this.state.files[path] = sha;
            else
                delete this.state.files[path];
        }
        if (plan.upload.length || plan.removeRemote.length) {
            const tree: TreeChange[] = [];
            for (const path of plan.upload) {
                const blob = await this.api<CreatedObject>('POST', `${this.repoPath(repo)}/git/blobs`, { content: arrayBufferToBase64(required(local.bytes, path)), encoding: 'base64' });
                if (blob.sha !== local.files[path])
                    throw new Error(`GitHub returned an unexpected hash: ${path}`);
                tree.push({ path, mode: remote.modes?.[path] || '100644', type: 'blob', sha: blob.sha });
            }
            for (const path of plan.removeRemote)
                tree.push({ path, mode: '100644', type: 'blob', sha: null });
            const createdTree = await this.api<CreatedObject>('POST', `${this.repoPath(repo)}/git/trees`, { base_tree: remote.treeSha, tree });
            const latest = await this.api<GitRef>('GET', `${this.repoPath(repo)}/git/ref/heads/main`);
            if (latest.object.sha !== remote.head)
                throw raceError();
            const commit = await this.api<CreatedObject>('POST', `${this.repoPath(repo)}/git/commits`, { message: `docs: sync vault (${stamp()})`, tree: createdTree.sha, parents: [remote.head] });
            await this.api('PATCH', `${this.repoPath(repo)}/git/refs/heads/main`, { sha: commit.sha, force: false });
            // Continue with this commit and snapshot; rereading the head could mix plans from different commits.
            remote = { ...remote, head: commit.sha, treeSha: createdTree.sha, files: hashes(remote.files) };
            for (const path of plan.upload) {
                remote.files[path] = own(local.files, path);
                this.state.files[path] = own(local.files, path);
            }
            for (const path of plan.removeRemote) {
                delete remote.files[path];
                delete this.state.files[path];
            }
            await this.persist();
        }
        const late: string[] = [];
        for (const path of plan.download) {
            const sha = required(remote.files, path) as string;
            const bytes = cache.get(sha) || await this.downloadBlob(repo, sha, path);
            if (await this.writeLocal(path, bytes, own(local.files, path))) {
                this.state.files[path] = own(remote.files, path);
                await this.persist();
            }
            else
                late.push(path);
        }
        for (const path of plan.removeLocal) {
            if (await this.deleteLocal(path, own(local.files, path))) {
                delete this.state.files[path];
                await this.persist();
            }
            else
                late.push(path);
        }
        const finalLocal = await this.localSnapshot();
        const finalPlan = await this.contentPlan(repo, this.state.files, finalLocal, remote, cache);
        for (const path of finalPlan.equivalent) {
            const r = own(remote.files, path);
            if (!late.includes(path)) {
                if (r)
                    this.state.files[path] = r;
                else
                    delete this.state.files[path];
            }
        }
        this.state.conflicts = finalPlan.conflicts;
        for (const path of late)
            if (!this.state.conflicts.some(c => c.path === path))
                this.state.conflicts.push({ path, base: own(base, path), local: own(finalLocal.files, path), remote: own(remote.files, path) });
        if (finalPlan.upload.length)
            this.dirty = true;
    }
    async resolveConflict(conflict: Conflict, choice: 'local' | 'remote'): Promise<void> {
        if (this.busy || this.authPending)
            throw new Error('Wait for the current operation to finish.');
        if (!['local', 'remote'].includes(choice) || !included(conflict.path, this.app.vault.configDir))
            throw new Error('Invalid conflict resolution.');
        this.busy = true;
        this.updateStatus();
        try {
            const repo = parseRepo(this.settings.repoUrl), remote = await this.remoteSnapshot(repo), local = await this.localSnapshot();
            const current = this.state.conflicts.find(c => c.path === conflict.path);
            if (!current || own(local.files, conflict.path) !== conflict.local || own(remote.files, conflict.path) !== conflict.remote)
                throw new Error('A version changed. Sync again and review the updated conflict.');
            if (own(local.files, conflict.path))
                await this.backup(conflict.path, required(local.bytes, conflict.path), 'conflict-local');
            if (own(remote.files, conflict.path))
                await this.backup(conflict.path, await this.downloadBlob(repo, required(remote.files, conflict.path) as string, conflict.path), 'conflict-github');
            const ancestor = choice === 'local' ? own(remote.files, conflict.path) : own(local.files, conflict.path);
            if (ancestor)
                this.state.files[conflict.path] = ancestor;
            else
                delete this.state.files[conflict.path];
            this.state.conflicts = this.state.conflicts.filter(c => c.path !== conflict.path);
            await this.persist();
        }
        finally {
            this.busy = false;
            this.updateStatus();
        }
        await this.sync(true);
    }
}
