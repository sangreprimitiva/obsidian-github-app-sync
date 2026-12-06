import { Notice, requestUrl } from 'obsidian';
import { SyncRuntime } from '../runtime';
import { DeviceCodeModal } from '../ui/device-modal';
import { parseRepo } from '../domain/paths';
import { message, pause } from '../domain/errors';
import type { AuthorizationSession, OAuthResponse } from '../types';
export abstract class AuthenticatedSync extends SyncRuntime {
    async disconnect(): Promise<void> {
        if (this.busy) {
            new Notice('Wait for synchronization to finish before disconnecting.');
            return;
        }
        this.cancelAuthorization();
        this.app.secretStorage.setSecret(this.tokenAccessKey, '');
        this.app.secretStorage.setSecret(this.tokenRefreshKey, '');
        this.settings.tokenExpiresAt = 0;
        await this.persist();
        this.updateStatus();
        new Notice('This device was disconnected from GitHub. Its comparison state and backups were retained.');
    }
    cancelAuthorization(session: AuthorizationSession | null = this.authSession, closeModal = true): void {
        if (!session)
            return;
        session.cancelled = true;
        if (this.authSession === session) {
            this.authSession = null;
            this.authPending = false;
        }
        if (session.modal && closeModal) {
            session.modal.done = true;
            session.modal.close();
        }
    }
    async authorize(): Promise<void> {
        if (this.authPending || this.busy) {
            new Notice('A GitHub operation is already running.');
            return;
        }
        if (!this.app.secretStorage) {
            new Notice('This plugin requires Obsidian 1.13.0 or later with SecretStorage.');
            return;
        }
        if (!this.settings.clientId || !this.settings.repoUrl) {
            new Notice('Enter the repository URL and GitHub App client ID first.');
            return;
        }
        const session: AuthorizationSession = { cancelled: false, modal: null };
        this.authSession = session;
        this.authPending = true;
        const current = () => this.authSession === session && !session.cancelled && !this.stopped;
        const clientId = this.settings.clientId;
        let modal: DeviceCodeModal | undefined;
        try {
            parseRepo(this.settings.repoUrl);
            const start = await this.formRequest('https://github.com/login/device/code', { client_id: clientId });
            if (!current())
                return;
            if (!start.device_code || !start.user_code)
                throw new Error(start.error_description || 'GitHub did not return a device code.');
            modal = new DeviceCodeModal(this.app, start.user_code, () => this.cancelAuthorization(session, false));
            session.modal = modal;
            modal.open();
            let interval = Math.max(5, Number(start.interval) || 5) * 1000;
            const deadline = Date.now() + (Number(start.expires_in) || 900) * 1000;
            while (current() && Date.now() < deadline) {
                await pause(interval);
                if (!current())
                    break;
                const result = await this.formRequest('https://github.com/login/oauth/access_token', {
                    client_id: clientId, device_code: start.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
                });
                if (!current())
                    return;
                if (result.access_token) {
                    if (this.settings.clientId !== clientId)
                        throw new Error('The client ID changed during authorization. Authorize this device again.');
                    this.storeTokens(result);
                    modal.done = true;
                    modal.close();
                    await this.persist();
                    if (current()) {
                        this.updateStatus();
                        new Notice('GitHub access was authorized on this device.');
                        this.scheduleSync(1000);
                    }
                    return;
                }
                if (result.error === 'authorization_pending')
                    continue;
                if (result.error === 'slow_down') {
                    interval = Math.max(interval + 5000, (Number(result.interval) || 0) * 1000);
                    continue;
                }
                throw new Error(result.error_description || result.error || 'Authorization failed.');
            }
            if (current())
                throw new Error('The code expired. Authorize this device again.');
        }
        catch (e) {
            if (current())
                new Notice(`GitHub: ${message(e)}`, 9000);
        }
        finally {
            if (this.authSession === session) {
                this.authPending = false;
                this.authSession = null;
            }
            if (modal) {
                modal.done = true;
                modal.close();
            }
        }
    }
    async formRequest(url: string, params: Record<string, string>): Promise<OAuthResponse> {
        const response = await requestUrl({ url, method: 'POST', contentType: 'application/x-www-form-urlencoded', headers: { Accept: 'application/json' }, body: new URLSearchParams(params).toString(), throw: false });
        const data = response.json as OAuthResponse;
        if (response.status >= 400)
            throw new Error(data.error_description || data.message || `HTTP ${response.status}`);
        return data;
    }
    storeTokens(data: OAuthResponse): void {
        this.app.secretStorage.setSecret(this.tokenAccessKey, data.access_token || '');
        this.app.secretStorage.setSecret(this.tokenRefreshKey, data.refresh_token || '');
        this.settings.tokenExpiresAt = data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : 0;
    }
    async accessToken(): Promise<string> {
        const token = this.app.secretStorage.getSecret(this.tokenAccessKey);
        if (!token)
            throw new Error('Authorize this device in Settings → GitHub App Sync.');
        if (!this.settings.tokenExpiresAt || Date.now() < this.settings.tokenExpiresAt - 120000)
            return token;
        if (this.refreshPromise)
            return this.refreshPromise;
        this.refreshPromise = (async () => {
            const refresh = this.app.secretStorage.getSecret(this.tokenRefreshKey);
            if (!refresh)
                throw new Error('Authorization expired. Authorize this device again.');
            const result = await this.formRequest('https://github.com/login/oauth/access_token', { client_id: this.settings.clientId, grant_type: 'refresh_token', refresh_token: refresh });
            if (!result.access_token)
                throw new Error(result.error_description || 'Authorization could not be renewed.');
            this.storeTokens(result);
            await this.persist();
            return result.access_token;
        })();
        try {
            return await this.refreshPromise;
        }
        finally {
            this.refreshPromise = null;
        }
    }
}
