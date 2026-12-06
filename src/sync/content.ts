import { VaultSync } from './vault';
import { hashes, own, required } from '../domain/records';
import { included } from '../domain/paths';
import { blobSha, comparableBytes } from '../domain/bytes';
import { planSync } from '../domain/plan';
import type { Repository, HashMap, LocalSnapshot, RemoteSnapshot, ContentPlan } from '../types';
function requiredCache(cache: Map<string, ArrayBuffer>, sha: string): ArrayBuffer { const value = cache.get(sha); if (!value)
    throw new Error('Downloaded content is missing.'); return value; }
export abstract class ContentSync extends VaultSync {
    async contentPlan(repo: Repository, base: HashMap, local: LocalSnapshot, remote: RemoteSnapshot, cache = new Map<string, ArrayBuffer>()): Promise<ContentPlan> {
        const b = hashes(base), l = hashes(local.files), r = hashes(remote.files);
        const digest = async (path: string, sha: string | null): Promise<string | null> => {
            if (!sha)
                return null;
            let bytes: ArrayBuffer;
            if (own(local.files, path) === sha)
                bytes = required(local.bytes, path);
            else {
                if (!cache.has(sha))
                    cache.set(sha, await this.downloadBlob(repo, sha, path));
                bytes = requiredCache(cache, sha);
            }
            return blobSha(comparableBytes(path, bytes));
        };
        for (const path of new Set([...Object.keys(base), ...Object.keys(local.files), ...Object.keys(remote.files)])) {
            if (!included(path, this.app.vault.configDir) || own(l, path) === own(r, path) || !/\.(?:md|txt|json|js|css|html|svg|yaml|yml|csv|tsv)$/i.test(path))
                continue;
            const originalBase = own(base, path), originalLocal = own(local.files, path), originalRemote = own(remote.files, path);
            if (originalBase)
                b[path] = await digest(path, originalBase);
            if (originalLocal)
                l[path] = await digest(path, originalLocal);
            if (originalRemote)
                r[path] = await digest(path, originalRemote);
        }
        const plan: ContentPlan = { ...planSync(b, l, r, this.app.vault.configDir), equivalent: [] };
        plan.conflicts = plan.conflicts.map(c => ({ path: c.path, base: own(base, c.path), local: own(local.files, c.path), remote: own(remote.files, c.path) }));
        // Agreed absence must clear the baseline too, so a later recreation is a new file.
        plan.equivalent = [...new Set([...Object.keys(base), ...Object.keys(l), ...Object.keys(r)])].filter(path => included(path, this.app.vault.configDir) && own(l, path) === own(r, path));
        return plan;
    }
}
