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
/** A path relative to the active configuration directory, or null for vault content. */
export function configurationPath(path: string, configDir: string): string | null {
    if (!safePath(configDir))
        throw new Error('The vault configuration directory is not a portable path.');
    const prefix = `${configDir}/`;
    if (path.toLowerCase() === configDir.toLowerCase())
        return '';
    return path.toLowerCase().startsWith(prefix.toLowerCase()) ? path.slice(prefix.length) : null;
}
export function excluded(path: string, configDir: string): boolean {
    const parts = path.split('/');
    if (parts.some(p => /^(?:\.git|\.trash|\.github-app-sync-backups|\.aws|\.ssh|\.gnupg|node_modules|__pycache__|\.venv)$/i.test(p)))
        return true;
    if (/^(?:tools|\.github-app-sync-tools|Entrega|\.github\/workflows)(?:\/|$)/i.test(path))
        return true;
    if (parts.some(p => /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|credentials.*|secrets?(?:\..*)?|id_(?:rsa|ed25519).*)$/i.test(p)))
        return true;
    if (/(?:\.pem|\.key|\.p12|\.pfx|\.kdbx)$/i.test(path))
        return true;
    if (/^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(parts[parts.length - 1] || ''))
        return true;
    const configuration = configurationPath(path, configDir);
    if (configuration !== null) {
        if (/^(?:app|appearance|core-plugins|community-plugins|hotkeys|types|bookmarks|templates)\.json$/i.test(configuration))
            return false;
        if (/^snippets\/[^/]+\.css$/i.test(configuration))
            return false;
        if (/^themes\/[^/]+\/(?:theme\.css|manifest\.json)$/i.test(configuration))
            return false;
        if (/^plugins\/[^/]+\/(?:[^/]+\.js|styles\.css|manifest\.json|README\.md)$/i.test(configuration))
            return false;
        return true;
    }
    // Other hidden root folders may contain another device's configuration.
    // Leave them untouched instead of treating inactive settings as vault content.
    if (parts.length > 1 && parts[0]?.startsWith('.'))
        return true;
    return false;
}
export function included(path: string, configDir: string): boolean { return safePath(path) && !excluded(path, configDir); }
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
export function visitFolder(path: string, configDir: string): boolean {
    if (!safePath(path))
        return false;
    const configuration = configurationPath(path, configDir);
    if (configuration === null) {
        if (configDir.toLowerCase().startsWith(`${path.toLowerCase()}/`))
            return true;
        return !excluded(`${path}/placeholder`, configDir);
    }
    return configuration === '' || /^(?:plugins|themes|snippets)$/i.test(configuration)
        || /^(?:plugins|themes)\/[^/]+$/i.test(configuration);
}
