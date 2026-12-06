import { TFile } from 'obsidian';
import { GitHubSync } from '../api/github';
import { BACKUPS, MAX_FILE_BYTES, MAX_TOTAL_BYTES } from '../constants';
import { hashes } from '../domain/records';
import { included, visitFolder, safePath, validatePortablePaths, configurationPath } from '../domain/paths';
import { blobSha } from '../domain/bytes';
import type { LocalSnapshot, ExpectedRead } from '../types';
export abstract class VaultSync extends GitHubSync {
    async localPaths(): Promise<string[]> {
        const found: string[] = [], adapter = this.app.vault.adapter;
        const visit = async (path: string): Promise<void> => { const result = await adapter.list(path); for (const file of result.files)
            if (included(file, this.app.vault.configDir))
                found.push(file); for (const folder of result.folders)
            if (visitFolder(folder, this.app.vault.configDir))
                await visit(folder); };
        await visit('');
        return found.sort();
    }
    async localSnapshot(): Promise<LocalSnapshot> {
        const files = hashes(), bytes = hashes<ArrayBuffer>(), names = new Set();
        let total = 0;
        for (const path of await this.localPaths()) {
            const folded = path.normalize('NFC').toLowerCase();
            if (names.has(folded))
                throw new Error(`Local filenames are incompatible with Windows: ${path}`);
            names.add(folded);
            const buffer = await this.app.vault.adapter.readBinary(path);
            total += buffer.byteLength;
            if (buffer.byteLength > MAX_FILE_BYTES || total > MAX_TOTAL_BYTES)
                throw new Error('The vault exceeds the limit of 50 MiB per file or 100 MiB in total.');
            bytes[path] = buffer;
            files[path] = await blobSha(buffer);
        }
        validatePortablePaths(Object.keys(files));
        return { files, bytes };
    }
    async ensureParent(path: string): Promise<void> {
        if (!safePath(path))
            throw new Error('Unsafe local path.');
        const parts = path.split('/').slice(0, -1), adapter = this.app.vault.adapter;
        for (let i = 1; i <= parts.length; i++) {
            const dir = parts.slice(0, i).join('/');
            if (!(await adapter.exists(dir)))
                await adapter.mkdir(dir);
        }
    }
    async backup(path: string, buffer: ArrayBuffer, label: string): Promise<string> {
        if (!safePath(path))
            throw new Error('Unsafe backup path.');
        this.backupCounter = (this.backupCounter || 0) + 1;
        const target = `${BACKUPS}/${new Date().toISOString().replace(/[:.]/g, '-')}-${this.deviceId}-${this.backupCounter}/${label}/${path}`;
        await this.ensureParent(target);
        await this.app.vault.adapter.writeBinary(target, buffer);
        return target;
    }
    async readExpected(path: string, expected: string | null): Promise<ExpectedRead> {
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(path)))
            return expected === null ? { ok: true, bytes: null } : { ok: false };
        const bytes = await adapter.readBinary(path);
        return { ok: await blobSha(bytes) === expected, bytes };
    }
    async writeLocal(path: string, buffer: ArrayBuffer, expected: string | null): Promise<boolean> {
        const before = await this.readExpected(path, expected);
        if (!before.ok)
            return false;
        if (before.bytes)
            await this.backup(path, before.bytes, 'local-before-download');
        await this.ensureParent(path);
        const file = this.app.vault.getAbstractFileByPath(path);
        this.applying = true;
        try {
            if (!(await this.readExpected(path, expected)).ok)
                return false;
            if (file instanceof TFile)
                await this.app.vault.modifyBinary(file, buffer);
            // Configuration files follow the active configuration directory allowlist.
            else if (!file && configurationPath(path, this.app.vault.configDir) === null)
                await this.app.vault.createBinary(path, buffer);
            else
                await this.app.vault.adapter.writeBinary(path, buffer);
            return true;
        }
        finally {
            this.applying = false;
        }
    }
    async deleteLocal(path: string, expected: string | null): Promise<boolean> {
        const before = await this.readExpected(path, expected);
        if (!before.ok)
            return false;
        if (before.bytes)
            await this.backup(path, before.bytes, 'local-before-delete');
        if (!(await this.readExpected(path, expected)).ok)
            return false;
        this.applying = true;
        // Remote deletions always retain a recoverable vault-local copy.
        try {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (file instanceof TFile) {
                const removed = await this.app.fileManager.trashFile(file);
                // Older mobile builds return void. Confirm the actual result and
                // avoid treating a cancelled deletion or a recreated file as removed.
                return removed !== false && !(await this.app.vault.adapter.exists(path));
            }
            else if (await this.app.vault.adapter.exists(path))
                await this.app.vault.adapter.remove(path);
            return true;
        }
        finally {
            this.applying = false;
        }
    }
}
