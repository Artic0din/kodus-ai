/**
 * CI guard: regenerate from schema and fail if any committed target file
 * has drifted. Run with `pnpm run env:check`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO_ROOT = join(__dirname, '..', '..');

type Target = { name: string; generated: string; committed: string };

// Local drift check — only repos that live inside kodus-ai are checked here.
// The kodus-installer drift check runs in CI (env-sync-release.yml) against
// the actual kodus-installer repo state.
const targets: Target[] = [
    {
        name: 'kodus-ai/.env.example',
        generated: 'kodus-ai.env.example',
        committed: join(REPO_ROOT, '.env.example'),
    },
    {
        name: 'kodus-ai/.env.template',
        generated: 'kodus-ai.env.template',
        committed: join(REPO_ROOT, '.env.template'),
    },
    {
        name: 'docs/_snippets/env-vars-generated.mdx',
        generated: 'env-vars-generated.mdx',
        committed: join(
            REPO_ROOT,
            'docs',
            '_snippets',
            'env-vars-generated.mdx',
        ),
    },
];

const tmp = mkdtempSync(join(tmpdir(), 'kodus-env-drift-'));
let drifted = 0;
try {
    // Run the generator in this same Node with ts-node's hook, without a shell:
    // the path is one argument, so a checkout path with spaces stays whole.
    execFileSync(
        process.execPath,
        ['-r', 'ts-node/register', join(__dirname, 'generate.ts')],
        {
            cwd: REPO_ROOT,
            env: { ...process.env, KODUS_ENV_OUT_DIR: tmp },
            stdio: 'inherit',
        },
    );

    for (const t of targets) {
        if (!existsSync(t.committed)) {
            console.error(`MISSING: ${t.committed}`);
            drifted += 1;
            continue;
        }
        const gen = readFileSync(join(tmp, t.generated), 'utf-8');
        const com = readFileSync(t.committed, 'utf-8');
        if (gen.trim() !== com.trim()) {
            console.error(`DRIFT: ${t.name}`);
            drifted += 1;
        } else {
            console.log(`OK:    ${t.name}`);
        }
    }
} finally {
    rmSync(tmp, { recursive: true, force: true });
}

if (drifted > 0) {
    console.error(
        `\n${drifted} target(s) drifted from .env.schema. Run \`pnpm run env:apply\` and commit.`,
    );
    process.exit(1);
}
console.log(`\nAll targets in sync with .env.schema.`);
