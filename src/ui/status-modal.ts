import { Modal, Setting, Notice, type App } from 'obsidian';
import type { SyncRuntime } from '../runtime';
import { message } from '../domain/errors';
export class StatusModal extends Modal {
    constructor(app: App, public plugin: SyncRuntime) { super(app); }
    onOpen() { this.render(); }
    render() {
        this.setTitle('GitHub App Sync');
        const el = this.contentEl;
        el.empty();
        const p = this.plugin;
        el.createDiv({ cls: 'github-app-sync-status', text: p.statusText() });
        new Setting(el).addButton(b => b.setButtonText('Sync now').setCta().onClick(async () => { await p.sync(true); this.render(); }));
        if (p.state.conflicts.length) {
            el.createEl('h3', { text: `Conflicts (${p.state.conflicts.length})` });
            el.createEl('p', { text: 'These files are paused until resolved; other files continue syncing. To merge both versions, edit the note, sync again to refresh the conflict, then keep the version on this device. Backups are saved in .github-app-sync-backups.' });
            for (const conflict of p.state.conflicts) {
                const row = el.createDiv({ cls: 'github-app-sync-conflict' });
                row.createEl('code', { text: conflict.path });
                const actions = row.createDiv({ cls: 'github-app-sync-actions' });
                for (const [choice, label] of [['local', 'Keep this device'], ['remote', 'Use GitHub']] as const) {
                    actions.createEl('button', { text: label }).addEventListener('click', () => {
                        void (async () => {
                            try {
                                await p.resolveConflict(conflict, choice);
                            }
                            catch (e) {
                                new Notice(message(e), 9000);
                            }
                            this.render();
                        })();
                    });
                }
            }
        }
        el.createEl('p', { text: 'GitHub keeps the commit history. Local recovery copies are not uploaded; see the plugin README for restoration steps.' });
    }
}
