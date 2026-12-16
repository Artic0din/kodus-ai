import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitEnvironmentToKeep } from '../../utils/git-environment.js';

// Real git, real simple-git: simple-git 4 strips ambient GIT_* variables
// unless allowed, which is invisible to the mocked tests.

const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
    execFileSync('git', args, {
        cwd,
        env: { ...process.env, ...env },
        encoding: 'utf-8',
    });

function repo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodus-git-env-'));
    git(dir, ['init', '-q', '-b', 'main']);
    git(dir, ['config', 'user.email', 't@kodus.io']);
    git(dir, ['config', 'user.name', 'test']);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    git(dir, ['add', 'a.txt']);
    git(dir, ['commit', '-qm', 'init']);
    return dir;
}

async function freshGitService(cwd: string) {
    vi.resetModules();
    const previous = process.cwd();
    process.chdir(cwd);
    try {
        const { gitService } = await import('../git.service.js');
        return gitService;
    } finally {
        process.chdir(previous);
    }
}

const stagedFiles = (diff: string) =>
    [...diff.matchAll(/^diff --git a\/(\S+)/gm)].map((match) => match[1]);

describe('gitService with the ambient git environment', () => {
    const saved = { ...process.env };
    afterEach(() => {
        process.env = { ...saved };
    });

    it('replays only the requested fix on its unmerged parent, even after HEAD moves', async () => {
        const dir = repo();
        try {
            git(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
            git(dir, ['checkout', '-qb', 'feature']);
            fs.writeFileSync(path.join(dir, 'a.txt'), 'feature\n');
            fs.writeFileSync(path.join(dir, 'sibling.txt'), 'dependency\n');
            git(dir, ['add', '.']);
            git(dir, ['commit', '-qm', 'feature']);
            const parent = git(dir, ['rev-parse', 'HEAD']).trim();
            fs.writeFileSync(path.join(dir, 'a.txt'), 'fixed\n');
            git(dir, ['commit', '-qam', 'fix']);
            const fix = git(dir, ['rev-parse', 'HEAD']).trim();
            git(dir, ['commit', '--allow-empty', '-qm', 'later']);

            const service = await freshGitService(dir);
            const upstream = git(dir, ['rev-parse', 'origin/main']).trim();
            expect((await service.getGitInfo()).mergeBaseSha).toBe(upstream);
            expect(parent).not.toBe(upstream);
            const { diff, range } = await service.getRevisionDiff({
                commit: 'HEAD~1',
            });
            const info = await service.getGitInfo(range);
            expect(info.commitSha).toBe(fix);
            expect(info.mergeBaseSha).toBe(parent);
            expect(stagedFiles(diff)).toEqual(['a.txt']);
            git(dir, ['checkout', '-q', info.mergeBaseSha!]);
            execFileSync('git', ['apply', '--index'], {
                cwd: dir,
                input: diff,
            });
            expect(git(dir, ['write-tree'])).toBe(
                git(dir, ['rev-parse', fix + '^{tree}']),
            );
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('reads the index a pre-commit hook points GIT_INDEX_FILE at', async () => {
        const dir = repo();
        fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
        // What `git commit -a` does before running pre-commit: stage into a
        // temporary index, leaving the real one untouched.
        const tempIndex = path.join(dir, '.git', 'index.commit');
        fs.copyFileSync(path.join(dir, '.git', 'index'), tempIndex);
        git(dir, ['add', 'a.txt'], { GIT_INDEX_FILE: tempIndex });

        const gitService = await freshGitService(dir);
        process.env.GIT_INDEX_FILE = tempIndex;
        process.chdir(dir);
        try {
            expect(stagedFiles(await gitService.getStagedDiff())).toEqual([
                'a.txt',
            ]);
        } finally {
            process.chdir(saved.PWD ?? os.tmpdir());
        }
    });

    it('keeps the repository and env-config variables, and only those', () => {
        const keep = gitEnvironmentToKeep({
            GIT_CONFIG_KEY_0: 'safe.directory',
            GIT_CONFIG_VALUE_0: '*',
            GIT_SSH_COMMAND: 'ssh -i key',
            EDITOR: 'vim',
        });

        expect(keep).toEqual(
            expect.arrayContaining([
                'GIT_INDEX_FILE',
                'GIT_DIR',
                'GIT_WORK_TREE',
                'GIT_CONFIG_COUNT',
                'GIT_CONFIG_KEY_0',
                'GIT_CONFIG_VALUE_0',
            ]),
        );
        expect(keep).not.toContain('GIT_SSH_COMMAND');
        expect(keep).not.toContain('EDITOR');
    });
});
