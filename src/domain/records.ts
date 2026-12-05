import type { HashMap } from '../types';
export const own = (object: HashMap, key: string): string | null => Object.prototype.hasOwnProperty.call(object, key) ? object[key] ?? null : null;
export const hashes = <T = string | null>(value?: Record<string, T>): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, value || {});
export function required<T>(record: Record<string, T>, key: string): T {
    const value = record[key];
    if (value === undefined || value === null)
        throw new Error(`Expected file is missing: ${key}`);
    return value;
}
