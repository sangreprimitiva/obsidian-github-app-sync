import { PluginSettingTab, Setting, type App } from 'obsidian';
import type { SyncRuntime } from '../runtime';
// The declarative API requires Obsidian 1.13; this plugin supports 1.11.4.
export class SyncSettingsTab extends PluginSettingTab {
    constructor(app: App, public plugin: SyncRuntime) { super(app, plugin); }
    display() {
        const el = this.containerEl;
        el.empty();
        const p = this.plugin;
        new Setting(el).setName('Connection and synchronization').setHeading();
        el.createEl('p', { text: 'Sync with a private repository on main. Each device authorizes access through your GitHub App; Git is not required.' });
        new Setting(el).setName('Private repository').setDesc('The vault repository URL. Use a fresh vault copy to connect a different repository.')
            .addText(t => t.setPlaceholder('https://github.com/owner/vault').setValue(p.settings.repoUrl)
            .onChange(async (v) => { p.settings.repoUrl = v.trim(); await p.persist(); }));
        new Setting(el).setName('GitHub App client ID').setDesc('Enable Device Flow and Contents: Read & write on the App. A client secret is not required.')
            .addText(t => t.setPlaceholder('Iv1.…').setValue(p.settings.clientId).onChange(async (v) => { p.settings.clientId = v.trim(); await p.persist(); }));
        new Setting(el).setName('Authorization').setDesc(p.hasToken() ? 'This device is authorized. Disconnecting removes its local authorization.' : 'This device has not been authorized.')
            .addButton(b => b.setButtonText('Authorize with GitHub').setCta().onClick(() => p.authorize()))
            .addButton(b => b.setButtonText('Disconnect').onClick(async () => { await p.disconnect(); this.display(); }));
        new Setting(el).setName('Automatic synchronization').setDesc('Send changes after editing, check GitHub periodically, and sync when Obsidian opens or becomes visible.')
            .addToggle(t => t.setValue(p.settings.autoSync).onChange(async (v) => { p.settings.autoSync = v; await p.persist(); p.resetInterval(); if (v)
            p.scheduleSync(1000); }));
        new Setting(el).setName('Editing delay').setDesc('Seconds of inactivity before syncing (5–120). Default: 15.')
            .addText(t => t.setValue(String(p.settings.debounceSeconds)).onChange(async (v) => { const n = Number(v); if (Number.isInteger(n) && n >= 5 && n <= 120) {
            p.settings.debounceSeconds = n;
            await p.persist();
        } }));
        new Setting(el).setName('Remote check interval').setDesc('Minutes between remote checks (1–60). Default: 5. Obsidian must be open.')
            .addText(t => t.setValue(String(p.settings.intervalMinutes)).onChange(async (v) => { const n = Number(v); if (Number.isInteger(n) && n >= 1 && n <= 60) {
            p.settings.intervalMinutes = n;
            await p.persist();
            p.resetInterval();
        } }));
        new Setting(el).setName('Status and conflicts').setDesc(p.statusText())
            .addButton(b => b.setButtonText('Open status').onClick(() => p.openStatus()))
            .addButton(b => b.setButtonText('Sync now').setCta().onClick(() => p.sync(true)));
        el.createEl('p', { text: 'Tokens use Obsidian SecretStorage. Device state, workspace layouts, credentials, and backups stay local. Use a single sync system for this vault.' });
    }
}
