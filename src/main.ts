import { SyncEngine } from './sync/engine';
/** Obsidian entry point; feature code lives in focused, mobile-compatible modules. */
export default class GitHubAppSyncPlugin extends SyncEngine {
    async onload(): Promise<void> { await this.initialize(); }
    onunload(): void { this.stop(); }
}
