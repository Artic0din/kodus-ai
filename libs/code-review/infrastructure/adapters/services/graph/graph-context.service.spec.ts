import type { FileChange } from '@libs/core/infrastructure/config/types/general/codeReview.type';
import type { IRepositoryService } from '@libs/code-review/domain/contracts/RepositoryService.contract';
import type { SandboxInstance } from '@libs/sandbox/domain/contracts/sandbox.provider';
import type { AstGraphRepository } from '../../repositories/astGraph.repository';
import { GraphContextService } from './graph-context.service';
import { KodusGraphCli } from './kodus-graph-cli';

jest.mock('@libs/core/log/logger', () => ({
    createLogger: () => ({
        log: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
    }),
}));

const makeFile = (
    filename: string,
    overrides: Partial<FileChange> = {},
): FileChange =>
    ({
        filename,
        status: 'modified',
        sha: 'abc123',
        content: null,
        additions: 3,
        deletions: 1,
        changes: 4,
        blob_url: '',
        raw_url: '',
        contents_url: '',
        patch: '@@ -1,3 +1,5 @@\n+export const x = 1;',
        ...overrides,
    }) as FileChange;

const makeSandbox = (overrides: Partial<SandboxInstance> = {}) => {
    const run = jest.fn().mockImplementation(async (cmd: string) => {
        if (cmd.includes('which kodus-graph')) {
            return { stdout: '/usr/local/bin/kodus-graph\n0.3.0\n', stderr: '', exitCode: 0 };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
    });

    return {
        type: 'local',
        sandboxId: 'sbx-1',
        repoDir: '/sandbox/repo',
        run,
        readFile: jest
            .fn()
            .mockResolvedValue('<CallGraph><Summary changedFunctions="1" /></CallGraph>'),
        writeFile: jest.fn().mockResolvedValue(undefined),
        cleanup: jest.fn(),
        remoteCommands: { grep: jest.fn(), read: jest.fn(), listDir: jest.fn() },
        ...overrides,
    } as unknown as jest.Mocked<SandboxInstance>;
};

const makeService = () => {
    const astGraphRepo = {
        exportSubgraphJsonString: jest
            .fn()
            .mockResolvedValue('{"nodes":[],"edges":[]}'),
    } as unknown as jest.Mocked<AstGraphRepository>;

    const repositoryService = {
        findById: jest.fn().mockResolvedValue({
            uuid: 'repo-uuid-1',
            astGraphSha: 'base-sha',
        }),
    } as unknown as jest.Mocked<IRepositoryService>;

    const cli = new KodusGraphCli();
    const service = new GraphContextService(
        astGraphRepo,
        repositoryService,
        cli,
    );

    return { service, astGraphRepo, repositoryService, cli };
};

describe('GraphContextService', () => {
    it('builds call graph context for a normal code PR with DB baseline', async () => {
        const { service, astGraphRepo } = makeService();
        const sandbox = makeSandbox();
        const files = [makeFile('src/service.ts')];

        const xml = await service.generateContext(
            sandbox,
            files,
            'repo-uuid-1',
            'main',
        );

        expect(xml).toContain('<CallGraph>');
        expect(astGraphRepo.exportSubgraphJsonString).toHaveBeenCalledWith(
            'repo-uuid-1',
            ['src/service.ts'],
            'base-sha',
        );
        const contextCmd = sandbox.run.mock.calls
            .map(([cmd]) => cmd as string)
            .find((cmd) => cmd.includes('kodus-graph context'));
        expect(contextCmd).toContain("'src/service.ts'");
    });

    it('falls back to legacy flow with baseBranch when DB baseline lookup or export fails', async () => {
        const { service, repositoryService } = makeService();
        repositoryService.findById.mockRejectedValue(
            new Error(
                'column RepositoryModel.ast_graph_merged_during_build does not exist',
            ),
        );
        const sandbox = makeSandbox();
        const files = [makeFile('src/service.ts')];

        const xml = await service.generateContext(
            sandbox,
            files,
            'repo-uuid-1',
            'main',
        );

        expect(xml).toContain('<CallGraph>');
        const cmds = sandbox.run.mock.calls.map(([cmd]) => cmd as string);
        expect(
            cmds.some(
                (cmd) => cmd.includes('git show') && cmd.includes('origin/main'),
            ),
        ).toBe(true);
    });

    it('returns empty string cleanly without running kodus-graph for deleted-only PRs', async () => {
        const { service } = makeService();
        const sandbox = makeSandbox();
        const deletedOnly = [
            makeFile('src/legacy.ts', { status: 'removed' }),
            makeFile('src/old-helper.py', { status: 'removed' }),
        ];

        await expect(
            service.generateContext(sandbox, deletedOnly, 'repo-uuid-1', 'main'),
        ).resolves.toBe('');
        await expect(
            service.generateContextLegacy(sandbox, deletedOnly, 'main'),
        ).resolves.toBe('');

        expect(sandbox.run).not.toHaveBeenCalled();
        expect(sandbox.readFile).not.toHaveBeenCalled();
    });

    it('returns empty string cleanly without running kodus-graph for non-code-only PRs', async () => {
        const { service } = makeService();
        const sandbox = makeSandbox();
        const docsOnly = [
            makeFile('README.md'),
            makeFile('package.json'),
            makeFile('pnpm-lock.yaml'),
            makeFile('assets/logo.png'),
            makeFile('Dockerfile'),
            makeFile('docs.ts/README'),
        ];

        await expect(
            service.generateContext(sandbox, docsOnly, 'repo-uuid-1', 'main'),
        ).resolves.toBe('');
        await expect(
            service.generateContextLegacy(sandbox, docsOnly, 'main'),
        ).resolves.toBe('');

        expect(sandbox.run).not.toHaveBeenCalled();
    });

    it('returns empty string cleanly for empty changedFiles', async () => {
        const { service } = makeService();
        const sandbox = makeSandbox();

        await expect(
            service.generateContext(sandbox, [], 'repo-uuid-1', 'main'),
        ).resolves.toBe('');
        await expect(
            service.generateContextLegacy(sandbox, [], 'main'),
        ).resolves.toBe('');

        expect(sandbox.run).not.toHaveBeenCalled();
    });

    it('handles renamed files by parsing head path and extracting base path from git and DB', async () => {
        const { service, astGraphRepo } = makeService();
        const sandbox = makeSandbox();
        const renamed = [
            makeFile('src/new-name.ts', {
                status: 'renamed',
                previous_filename: 'src/old-name.ts',
            }),
        ];

        await service.generateContext(sandbox, renamed, 'repo-uuid-1', 'main');

        expect(astGraphRepo.exportSubgraphJsonString).toHaveBeenCalledWith(
            'repo-uuid-1',
            expect.arrayContaining(['src/old-name.ts', 'src/new-name.ts']),
            'base-sha',
        );
        const contextCmd = sandbox.run.mock.calls
            .map(([cmd]) => cmd as string)
            .find((cmd) => cmd.includes('kodus-graph context'));
        expect(contextCmd).toContain("'src/new-name.ts'");
        expect(contextCmd).not.toContain("'src/old-name.ts'");

        sandbox.run.mockClear();
        sandbox.writeFile.mockClear();
        await service.generateContextLegacy(sandbox, renamed, 'main');

        const gitShowCmd = sandbox.run.mock.calls
            .map(([cmd]) => cmd as string)
            .find((cmd) => cmd.includes('git show'));
        expect(gitShowCmd).toContain("'src/old-name.ts'");
        const diffWrite = sandbox.writeFile.mock.calls.find(([p]) =>
            (p as string).endsWith('pr.diff'),
        );
        expect(diffWrite?.[1]).toContain('--- a/src/old-name.ts');
        expect(diffWrite?.[1]).toContain('+++ b/src/new-name.ts');
    });

    it('filters removed and non-code files out of head CLI args on mixed PRs while keeping base paths for git history', async () => {
        const { service } = makeService();
        const sandbox = makeSandbox();
        const mixed = [
            makeFile('src/deleted.ts', { status: 'removed' }),
            makeFile('src/active.ts', { status: 'modified' }),
            makeFile('README.md', { status: 'modified' }),
        ];

        const xml = await service.generateContextLegacy(sandbox, mixed, 'main');

        expect(xml).toContain('<CallGraph>');
        const contextCmd = sandbox.run.mock.calls
            .map(([cmd]) => cmd as string)
            .find((cmd) => cmd.includes('kodus-graph context'));
        expect(contextCmd).toContain("'src/active.ts'");
        expect(contextCmd).not.toContain("'src/deleted.ts'");
        expect(contextCmd).not.toContain("'README.md'");

        const gitShowCmd = sandbox.run.mock.calls
            .map(([cmd]) => cmd as string)
            .find((cmd) => cmd.includes('git show'));
        expect(gitShowCmd).toContain("'src/active.ts'");
        expect(gitShowCmd).toContain("'src/deleted.ts'");
        expect(gitShowCmd).not.toContain("'README.md'");
    });

    it('guards mkdir in buildBaseGraphFromGit so root-level files do not create conflicting directories', async () => {
        const { service } = makeService();
        const sandbox = makeSandbox();
        const files = [makeFile('index.ts')];

        await service.generateContextLegacy(sandbox, files, 'main');

        const gitShowCmd = sandbox.run.mock.calls
            .map(([cmd]) => cmd as string)
            .find((cmd) => cmd.includes('git show'));
        expect(gitShowCmd).toBeDefined();
        expect(gitShowCmd).toContain('case "$f" in */*)');
    });

    it('propagates clear causes for genuine CLI failures on code PRs', async () => {
        const { service } = makeService();
        const files = [makeFile('src/app.ts')];

        // 1. kodus-graph install failure
        const installFailSandbox = makeSandbox({
            run: jest
                .fn()
                .mockResolvedValueOnce({ stdout: '', stderr: '', exitCode: 0 })
                .mockResolvedValueOnce({
                    stdout: '',
                    stderr: 'network error',
                    exitCode: 1,
                }),
        });
        await expect(
            service.generateContextLegacy(installFailSandbox, files),
        ).rejects.toThrow('kodus-graph install failed (exit=1)');

        // 2. kodus-graph context non-zero exit
        const contextFailSandbox = makeSandbox({
            run: jest.fn().mockImplementation(async (cmd: string) => {
                if (cmd.includes('which kodus-graph')) {
                    return {
                        stdout: '/usr/local/bin/kodus-graph\n0.3.0\n',
                        stderr: '',
                        exitCode: 0,
                    };
                }
                if (cmd.includes('kodus-graph context')) {
                    return {
                        stdout: '',
                        stderr: 'panic: syntax tree overflow',
                        exitCode: 2,
                    };
                }
                return { stdout: '', stderr: '', exitCode: 0 };
            }),
        });
        await expect(
            service.generateContextLegacy(contextFailSandbox, files),
        ).rejects.toThrow('kodus-graph context failed (exit=2)');

        // 3. kodus-graph context timeout
        const contextTimeoutSandbox = makeSandbox({
            run: jest.fn().mockImplementation(async (cmd: string) => {
                if (cmd.includes('which kodus-graph')) {
                    return {
                        stdout: '/usr/local/bin/kodus-graph\n0.3.0\n',
                        stderr: '',
                        exitCode: 0,
                    };
                }
                if (cmd.includes('kodus-graph context')) {
                    throw Object.assign(
                        new Error('Command timed out after 60000ms'),
                        { name: 'TimeoutError' },
                    );
                }
                return { stdout: '', stderr: '', exitCode: 0 };
            }),
        });
        await expect(
            service.generateContextLegacy(contextTimeoutSandbox, files),
        ).rejects.toThrow('kodus-graph context timed out');

        // 4. context.xml unreadable after exit 0
        const unreadableSandbox = makeSandbox({
            readFile: jest.fn().mockRejectedValue(new Error('ENOENT')),
        });
        await expect(
            service.generateContextLegacy(unreadableSandbox, files),
        ).rejects.toThrow('context.xml could not be read');
    });
});
