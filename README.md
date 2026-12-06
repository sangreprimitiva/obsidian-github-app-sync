<h1 align="center">GitHub App Sync</h1>

<p align="center">GitHub synchronization for Obsidian.</p>

GitHub App Sync connects Obsidian directly to GitHub using a GitHub App. Your notes remain ordinary local files, GitHub keeps their version history, and each device authorizes its own access. No Git installation, command line, or separate sync server is required.

[Download](https://github.com/sangreprimitiva/obsidian-github-app-sync/releases) · [Setup](#connect-github) · [Recovery](#conflicts-and-recovery)

- **Local files first.** Read and edit your vault offline; synchronize when Obsidian is open and connected.
- **Desktop and mobile.** Uses Obsidian's native request and vault APIs.
- **Explicit conflict resolution.** Review competing edits without blocking unrelated files.
- **Recoverable changes.** Local backups precede replacements and deletions, alongside GitHub's commit history.

Requires **Obsidian 1.13.0 or later**, a private repository on GitHub.com, and your own GitHub App. The plugin uses the vault’s active configuration directory, including custom configuration directories. Use the same configuration directory path on devices that share configuration files.

## Install

1. Download `main.js`, `manifest.json`, and `styles.css` from the same [release](https://github.com/sangreprimitiva/obsidian-github-app-sync/releases).
2. Create `<vault>/<configuration-directory>/plugins/github-app-sync/` and place those three files directly inside it. The configuration directory is `.obsidian` unless you have selected a custom directory.
3. Restart Obsidian and enable **GitHub App Sync** under **Settings → Community plugins**.
4. Open **Settings → GitHub App Sync** to configure GitHub access.

Install the plugin and authorize it separately on each device. Keep `data.json`, credentials, and backups local to that device.

## Connect GitHub

![GitHub App Sync settings before connecting a repository](docs/assets/github-app-sync-settings.png)

### Prepare the repository

Create a **private** repository with an initial commit, such as an initial README, and make sure its branch is named `main`. GitHub App Sync requires an existing `main` branch and rejects public repositories.

The first sync combines local and remote files. If both sides contain incompatible versions of the same file, you choose which version to keep.

### Register and install a GitHub App

In GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**. Configure:

| Setting | Value |
| --- | --- |
| App name | A unique name you recognize |
| Homepage URL | Your profile or project website |
| Callback URL | Leave empty; Device Flow does not use it |
| Expire user authorization tokens | Enabled |
| Enable Device Flow | Enabled |
| Webhook → Active | Disabled |
| Repository permissions → Contents | **Read & write** |
| Metadata | Read, included automatically by GitHub |
| Other permissions | No additional permissions |

After registration, open **Install App**, choose the repository owner's account, and select **Only select repositories**. Grant access to the vault's repository. Installing the App and authorizing a device are separate steps.

Copy the App's **Client ID**, rather than its App ID. Device Flow does not require a client secret or private key.

GitHub's documentation covers [App registration](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app), [Device Flow authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), and [installing your App](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app).

### Authorize a device

Enter the repository URL and Client ID in **Settings → GitHub App Sync**, then start authorization. Open [github.com/login/device](https://github.com/login/device), enter the code shown by the plugin, and verify your App's name before approving access. Run a manual sync and check its status.

Access and refresh tokens are stored in [Obsidian SecretStorage](https://docs.obsidian.md/plugins/guides/secret-storage). The local `data.json` stores settings, a device identifier, and the comparison state; it is excluded from synchronization. Disconnecting removes that device's tokens while retaining its comparison state and backups. You can also revoke access in GitHub.

To connect a different repository, start with a fresh vault copy and a new local setup. An existing sync state cannot be switched to another repository.

## Everyday use

Automatic synchronization waits **15 seconds after editing** and checks GitHub every **5 minutes**. You can change these intervals to 5–120 seconds and 1–60 minutes, respectively. The plugin also checks when Obsidian opens or becomes visible again.

Obsidian must be open for synchronization to run. Mobile operating systems may suspend it in the background. Wait for sync to finish before continuing on another device, and use a single synchronization system for this vault.

Notes, images, and approved stable configuration files are synchronized, including installed plugin, theme, and snippet files. Restart Obsidian after receiving configuration or plugin code changes so they can take effect.

### Scope and limits

| Category | Excluded from synchronization |
| --- | --- |
| Device state | Workspace layouts, caches, and every plugin's `data.json` in the active configuration directory |
| Other hidden root folders | Inactive configuration folders and hidden content folders at the vault root; their contents remain local |
| Recovery and Git | `.github-app-sync-backups`, `.trash`, and `.git` |
| Credentials | `.env`, `.ssh`, `.aws`, private keys, and similar sensitive files |
| Development and delivery | `node_modules`, `tools`, `.github-app-sync-tools`, `Entrega`, and `.github/workflows` |

Stable Obsidian configuration uses an explicit allowlist relative to the vault’s active configuration directory. Other hidden folders at the vault root are excluded so an inactive configuration cannot expose device state or credentials. Hidden root files such as `.gitignore` and hidden subfolders within ordinary content folders remain eligible unless another exclusion applies. Files excluded by this policy are left untouched locally and on GitHub; they are not deleted. The limits are **50 MiB per file** and **100 MiB total** for included files. Symlinks, submodules, and paths that cannot be shared safely across devices are rejected, including names that differ only in capitalization.

## Conflicts and recovery

GitHub App Sync compares each file with its last synchronized version. A change on one side is propagated; competing changes pause that file until you resolve the conflict. Other files continue syncing. CRLF/LF line endings and JSON formatting or key order do not create artificial conflicts, and downloaded files retain their original bytes.

Open the status and conflicts dialog to keep either this device's version or GitHub's version. To merge changes, edit the note, sync again to refresh the conflict, then keep the local version. Decisions are rejected if the file changed after the conflict was loaded. Updates never force the branch; a concurrent change to `main` triggers a fresh comparison and up to three attempts.

Before replacing or deleting a local file, the plugin saves a copy in `.github-app-sync-backups`. Deletions of indexed vault files also respect Obsidian’s configured trash preference. Conflict resolution backs up both available versions. To restore a file:

1. Pause automatic sync and wait for any active operation to finish.
2. Show hidden folders in your file manager and find the file inside `.github-app-sync-backups`.
3. Copy the chosen version back to its original vault path and review it in Obsidian.
4. Sync manually, resolve any conflict, and resume automatic sync.

GitHub's commit history provides another recovery path. Local backups are not uploaded; keep an independent backup of the vault as well.

## Privacy and troubleshooting

GitHub is the only external service: `github.com` handles authorization and token renewal; `api.github.com` handles repository requests and file transfers. GitHub receives the included filenames, contents, and commits needed for synchronization. Tokens are sent only to GitHub and are not written to synchronized files. The **Copy code** button writes only the displayed authorization code to the system clipboard when you select it; the plugin never reads clipboard contents. There is no telemetry, analytics, advertising, or separate backend.

Access is limited by both the App installation's selected repositories and the authorized account's permissions. For common errors:

- **404:** Check the repository URL, the App's installation access, and the existence of `main`.
- **401:** Authorization expired or was revoked; authorize the device again.
- **403:** Check write permissions, branch rules, or GitHub API rate limits.

## Development

Use **Node.js 22.13+** and npm:

```sh
npm ci
npm run check
```

The checks run strict TypeScript validation, ESLint, tests, and the production build. Tests compile the TypeScript modules with simulated Obsidian and GitHub APIs; they do not contact GitHub or use a real vault. `src/main.ts` handles lifecycle only, with domain, authentication, API, sync, and UI modules kept separate. `main.js` is generated by esbuild and excluded from source control.

Releases use SemVer tags such as `1.1.0`, without a `v` prefix, matching `manifest.json`, `package.json`, and `versions.json`. Each release provides `main.js`, `manifest.json`, and `styles.css` as individual installation assets. See [CONTRIBUTING.md](CONTRIBUTING.md) for the development and release workflow.

## License

[0BSD](LICENSE). The project uses the [official Obsidian sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin) as its scaffold; attribution and the exact source revision are recorded in [PROVENANCE.md](PROVENANCE.md).
