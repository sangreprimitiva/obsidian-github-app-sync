import { PluginSettingTab, type App, type SettingDefinitionItem } from 'obsidian';
import type { SyncRuntime } from '../runtime';

type ControlKey = 'repoUrl' | 'clientId' | 'autoSync' | 'debounceSeconds' | 'intervalMinutes';

function validInterval(value: unknown, min: number, max: number): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export class SyncSettingsTab extends PluginSettingTab {
    constructor(app: App, public plugin: SyncRuntime) { super(app, plugin); }

    override getSettingDefinitions(): SettingDefinitionItem<ControlKey>[] {
        const p = this.plugin;
        return [{
            type: 'group', heading: 'Connection and synchronization', items: [
                { name: 'GitHub connection', desc: 'Sync with a private repository on main. Each device authorizes access through your GitHub App; Git is not required.' },
                { name: 'Private repository', desc: 'The vault repository URL. Use a fresh vault copy to connect a different repository.',
                    control: { type: 'text', key: 'repoUrl', placeholder: 'https://github.com/owner/vault' } },
                { name: 'GitHub App client ID', desc: 'Enable Device Flow and Contents: Read & write on the App. A client secret is not required.',
                    control: { type: 'text', key: 'clientId', placeholder: 'Iv1.…' } },
                { name: 'Authorization', desc: p.hasToken() ? 'This device is authorized. Disconnecting removes its local authorization.' : 'This device has not been authorized.',
                    render: setting => {
                        setting.addButton(b => b.setButtonText('Authorize with GitHub').setCta().onClick(async () => { await p.authorize(); this.update(); }))
                            .addButton(b => b.setButtonText('Disconnect').onClick(async () => { await p.disconnect(); this.update(); }));
                    } },
                { name: 'Automatic synchronization', desc: 'Send changes after editing, check GitHub periodically, and sync when Obsidian opens or becomes visible.',
                    control: { type: 'toggle', key: 'autoSync' } },
                { name: 'Editing delay', desc: 'Seconds of inactivity before syncing (5–120). Default: 15.',
                    control: { type: 'number', key: 'debounceSeconds', min: 5, max: 120, step: 1,
                        validate: value => validInterval(value, 5, 120) ? undefined : 'Enter a whole number from 5 to 120.' } },
                { name: 'Remote check interval', desc: 'Minutes between remote checks (1–60). Default: 5. Obsidian must be open.',
                    control: { type: 'number', key: 'intervalMinutes', min: 1, max: 60, step: 1,
                        validate: value => validInterval(value, 1, 60) ? undefined : 'Enter a whole number from 1 to 60.' } },
                { name: 'Status and conflicts', desc: p.statusText(), render: setting => {
                    setting.addButton(b => b.setButtonText('Open status').onClick(() => p.openStatus()))
                        .addButton(b => b.setButtonText('Sync now').setCta().onClick(async () => { await p.sync(true); this.update(); }));
                } },
                { name: 'Local device data', desc: 'Tokens use Obsidian SecretStorage. Device state, workspace layouts, credentials, and backups stay local. Use a single sync system for this vault.' },
            ],
        }];
    }

    override getControlValue(key: string): unknown {
        switch (key) {
            case 'repoUrl': case 'clientId': case 'autoSync': case 'debounceSeconds': case 'intervalMinutes':
                return this.plugin.settings[key];
            default: return undefined;
        }
    }

    override async setControlValue(key: string, value: unknown): Promise<void> {
        const p = this.plugin;
        switch (key) {
            case 'repoUrl': case 'clientId':
                if (typeof value !== 'string') return;
                p.settings[key] = value.trim();
                break;
            case 'autoSync':
                if (typeof value !== 'boolean') return;
                p.settings.autoSync = value;
                break;
            case 'debounceSeconds':
                if (!validInterval(value, 5, 120)) return;
                p.settings.debounceSeconds = value;
                break;
            case 'intervalMinutes':
                if (!validInterval(value, 1, 60)) return;
                p.settings.intervalMinutes = value;
                break;
            default: return;
        }
        await p.persist();
        if (key === 'autoSync' || key === 'intervalMinutes')
            p.resetInterval();
        if (key === 'autoSync' && value)
            p.scheduleSync(1000);
    }
}
