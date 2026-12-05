// The portable allowlist intentionally supports the default configuration directory only.
import type { Repository } from '../types';
export function parseRepo(value: string): Repository {
    const trimmed = String(value || '').trim().replace(/\/+$/, '').replace(/\.git$/i, '');
    const match = trimmed.match(/^(?:https:\/\/github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/([A-Za-z0-9_.-]+)$/i);
    if (!match || ['.', '..'].includes(match[2] || ''))
        throw new Error('Enter https://github.com/owner/repository.');
    return { owner: match[1] || '', repo: match[2] || '', key: `${(match[1] || '').toLowerCase()}/${(match[2] || '').toLowerCase()}` };
}
export function safePath(path: string): boolean {
    // eslint-disable-next-line no-control-regex -- Reject NUL and every ASCII control character in a portable path.
    if (typeof path !== 'string' || !path || path.startsWith('/') || /[\\\x00-\x1f<>:"|?*]/.test(path))
        return false;
    return path.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part)
        && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
export function excluded(path: string): boolean {
    const parts = path.split('/');
    if (parts.some(p => /^(?:\.git|\.trash|\.github-app-sync-backups|\.aws|\.ssh|\.gnupg|node_modules|__pycache__|\.venv)$/i.test(p)))
        return true;
    if (/^(?:tools|\.github-app-sync-tools|Entrega|\.github\/workflows)(?:\/|$)/i.test(path))
        return true;
    if (parts.some(p => /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|credentials.*|secrets?(?:\..*)?|id_(?:rsa|ed25519).*)$/i.test(p)))
        return true;
    if (/(?:\.pem|\.key|\.p12|\.pfx|\.kdbx)$/i.test(path))
        return true;
    if (/^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(parts.at(-1) || ''))
        return true;
    if (/^\.obsidian\//i.test(path)) {
        if (/^\.obsidian\/(?:app|appearance|core-plugins|community-plugins|hotkeys|types|bookmarks|templates)\.json$/i.test(path))
            return false;
        if (/^\.obsidian\/snippets\/[^/]+\.css$/i.test(path))
            return false;
        if (/^\.obsidian\/themes\/[^/]+\/(?:theme\.css|manifest\.json)$/i.test(path))
            return false;
        if (/^\.obsidian\/plugins\/[^/]+\/(?:[^/]+\.js|styles\.css|manifest\.json|README\.md)$/i.test(path))
            return false;
        return true;
    }
    return false;
}
export function included(path: string): boolean { return safePath(path) && !excluded(path); }
export function validatePortablePaths(paths: string[]): void {
    const seen = new Map<string, {
        spelling: string;
        kind: string;
    }>();
    for (const path of paths) {
        const parts = path.split('/');
        for (let i = 1; i <= parts.length; i++) {
            const spelling = parts.slice(0, i).join('/'), key = spelling.normalize('NFC').toLowerCase(), kind = i === parts.length ? 'file' : 'folder';
            const before = seen.get(key);
            if (before && (before.spelling !== spelling || before.kind !== kind))
                throw new Error(`Paths are incompatible across devices: ${before.spelling} / ${spelling}`);
            seen.set(key, { spelling, kind });
        }
    }
}
export function visitFolder(path: string): boolean {
    if (!safePath(path) || excluded(path) && !path.startsWith('.obsidian/'))
        return false;
    if (!path.startsWith('.obsidian'))
        return !excluded(`${path}/placeholder`);
    return path === '.obsidian' || path === '.obsidian/plugins' || path === '.obsidian/themes' || path === '.obsidian/snippets'
        || /^\.obsidian\/(?:plugins|themes)\/[^/]+$/.test(path);
}
