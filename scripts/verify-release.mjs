import fs from 'node:fs';
const read = name => JSON.parse(fs.readFileSync(name, 'utf8'));
const version = process.env.RELEASE_VERSION;
const manifest = read('manifest.json');
if (manifest.id !== 'github-app-sync' || manifest.name !== 'GitHub App Sync' || manifest.author !== 'sangreprimitiva' || read('package.json').name !== 'obsidian-github-app-sync') throw new Error('Release identity does not match GitHub App Sync.');
if (!version || !/^\d+\.\d+\.\d+$/.test(version) || manifest.version !== version || read('package.json').version !== version || read('versions.json')[version] !== manifest.minAppVersion) throw new Error('Release tag, manifest, package and minimum app version must agree (x.y.z, no v).');
console.log(`Release ${version} metadata verified.`);
