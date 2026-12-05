import type { Bytes } from '../types';
function byteArray(value: Bytes): Uint8Array<ArrayBuffer> { return value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value); }
export async function blobSha(buffer: Bytes): Promise<string> {
    const bytes = byteArray(buffer), header = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const input = new Uint8Array(header.length + bytes.length);
    input.set(header);
    input.set(bytes, header.length);
    const hash = await window.crypto.subtle.digest('SHA-1', input);
    return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export function comparableBytes(path: string, buffer: Bytes): Bytes {
    if (!/\.(?:md|txt|json|js|css|html|svg|yaml|yml|csv|tsv)$/i.test(path))
        return buffer;
    try {
        let text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        if (text.includes('\0'))
            return buffer;
        text = text.replace(/\r\n/g, '\n');
        if (/\.json$/i.test(path)) {
            const sort = (value: unknown): unknown => Array.isArray(value) ? value.map(sort) : value && typeof value === 'object'
                ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sort((value as Record<string, unknown>)[key])])) : value;
            try {
                text = JSON.stringify(sort(JSON.parse(text) as unknown));
            }
            catch { /* Invalid JSON keeps its original text comparison. */ }
        }
        return new TextEncoder().encode(text);
    }
    catch {
        return buffer;
    }
}
export function equalBytes(a: Bytes, b: Bytes): boolean {
    if (a.byteLength !== b.byteLength)
        return false;
    const x = byteArray(a), y = byteArray(b);
    for (let i = 0; i < x.length; i++)
        if (x[i] !== y[i])
            return false;
    return true;
}
