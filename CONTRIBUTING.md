# Contributing

Use Node.js 22.13 or later and npm. Install dependencies with `npm ci`, then run `npm run check` before submitting a change. Generated files, credentials, and personal vault contents do not belong in this repository.

## Project structure

- `src/main.ts`: the Obsidian entry point and lifecycle.
- `src/runtime.ts`: local settings, state, registered events, and timers.
- `src/domain/`: portable paths, hashes, content comparison, and three-way planning.
- `src/auth/`: Device Flow, token renewal, and SecretStorage.
- `src/api/`: authenticated requests and verified GitHub snapshots.
- `src/sync/`: local file operations and application of the sync plan.
- `src/ui/`: settings, authorization, and conflict dialogs.
- `tests/`: regression tests with simulated Obsidian and GitHub APIs.

Keep TypeScript strict and the entry point small. Preserve mobile compatibility by using Obsidian's native APIs rather than Node or Electron APIs. Keep behavior changes separate from refactoring so reviewers can assess their effect on stored data.

## Data and protocol invariants

Preserve explicit conflict decisions, recoverable local backups, protection against concurrent edits, portable paths, and credential exclusions. A mutable GitHub reference must never reuse a cached HTTP snapshot. Updates must not force the branch or resolve conflicts silently. Text normalization may ignore CRLF/LF differences and JSON formatting, but downloaded bytes and genuine content changes must remain intact.

The application ID is `github-app-sync`. Token names are scoped to that ID and a device identifier; defaults must not contain a repository URL, Client ID, token, or personal configuration. Review and document changes to external requests or synchronized data.

## Test and build

```sh
npm ci
npm run check
```

The checks run TypeScript, ESLint, regression tests, and a production esbuild bundle. Tests do not access the network or a real vault. `npm run dev` starts the development watcher. Do not commit `main.js`, `node_modules`, `.test-build`, `data.json`, or credentials.

For a manual test, copy `main.js`, `manifest.json`, and `styles.css` into `<test-vault>/.obsidian/plugins/github-app-sync/`, restart Obsidian, and enable **GitHub App Sync**. Use a dedicated test repository and GitHub App. Check desktop and mobile behavior before claiming compatibility; simulated tests do not replace iOS or Android testing.

## Releases

1. Update the package version and run the versioning script to update `manifest.json` and `versions.json`. Keep the actual minimum supported Obsidian version accurate.
2. Run `npm run check` and review the source changes.
3. Create and push an existing SemVer tag such as `1.1.0`, without a `v` prefix, matching the version metadata.
4. The tag starts the **Release** workflow. It runs the checks, verifies two identical builds, attests the individual assets through GitHub Actions, and creates a draft. To retry manually, select the same version tag for the workflow ref; do not dispatch another run while the tag-triggered run is active.
5. Download the draft assets and verify them with `gh attestation verify <asset> --repo sangreprimitiva/obsidian-github-app-sync --source-ref refs/tags/<version> --source-digest <commit> --deny-self-hosted-runners`. Review the draft before publishing.

The release must include `main.js`, `manifest.json`, and `styles.css` as individual files. Vault data, local settings, and credentials must never be included.
