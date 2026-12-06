import type { HashMap, SyncPlan, Conflict } from '../types';
import { own } from './records';
import { included } from './paths';
export function planSync(base: HashMap, local: HashMap, remote: HashMap, configDir: string): SyncPlan {
    const upload: string[] = [], download: string[] = [], removeLocal: string[] = [], removeRemote: string[] = [], conflicts: Conflict[] = [];
    const paths = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    for (const path of [...paths].sort()) {
        if (!included(path, configDir))
            continue;
        const b = own(base, path), l = own(local, path), r = own(remote, path);
        if (l === r)
            continue;
        const lc = l !== b, rc = r !== b;
        if (lc && rc)
            conflicts.push({ path, base: b, local: l, remote: r });
        else if (lc)
            (l ? upload : removeRemote).push(path);
        else if (rc)
            (r ? download : removeLocal).push(path);
    }
    return { upload, download, removeLocal, removeRemote, conflicts };
}
