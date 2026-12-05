export const pause = (milliseconds: number): Promise<void> => new Promise(resolve => window.setTimeout(resolve, milliseconds));
export const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
export const stamp = (): string => new Date().toISOString();
export class SyncError extends Error {
    status?: number;
    retryable = false;
}
export function raceError(): SyncError { const error = new SyncError('The main branch changed during upload. Retrying with the latest state.'); error.retryable = true; return error; }
export function retryable(error: unknown): boolean { return error instanceof Error && 'retryable' in error && error.retryable === true; }
export function requestFailure(error: unknown): boolean { return error instanceof Error && (('status' in error && Boolean(error.status)) || retryable(error)); }
