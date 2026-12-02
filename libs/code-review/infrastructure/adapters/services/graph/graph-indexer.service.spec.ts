import { AST_GRAPH_BUILD_TIMEOUT_MS } from '@libs/code-review/domain/graph-job-attempt';
import type { SandboxInstance } from '@libs/sandbox/domain/contracts/sandbox.provider';
import type { AstGraphRepository } from '../../repositories/astGraph.repository';
import { GraphIndexerService } from './graph-indexer.service';
import { KodusGraphCli } from './kodus-graph-cli';

jest.mock('@libs/core/log/logger', () => ({
    createLogger: () => ({ log: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

describe('full AST graph parse deadline', () => {
    it.each([
        ['local', 20 * 60_000],
        ['e2b', 10 * 60_000],
    ] as const)(
        'allows the %s sandbox its full-build budget',
        async (type, timeoutMs) => {
            const run = jest.fn().mockResolvedValue({
                stdout: '/bin/kodus-graph\n0.3.0\n',
                stderr: '',
                exitCode: 0,
            });
            const sandbox = {
                type,
                repoDir: '/sandbox/checkout',
                run,
                readFile: jest.fn().mockResolvedValue(
                    JSON.stringify({
                        nodes: [{ qualified_name: 'source.ts::example' }],
                        edges: [],
                    }),
                ),
            } as SandboxInstance;
            const repository = {
                updateBuildStatus: jest.fn(),
                fullRebuild: jest
                    .fn()
                    .mockResolvedValue({ nodeCount: 1, edgeCount: 0 }),
            } as unknown as AstGraphRepository;
            const signal = new AbortController().signal;

            await new GraphIndexerService(
                repository,
                new KodusGraphCli(),
            ).fullBuild({
                repositoryId: 'repo',
                headSha: 'head',
                sandbox,
                signal,
                job: { jobId: 'job', attemptId: 'attempt' },
            });

            expect(run).toHaveBeenCalledWith(
                expect.stringContaining('kodus-graph parse --all'),
                {
                    timeoutMs,
                    signal,
                },
            );
            expect(AST_GRAPH_BUILD_TIMEOUT_MS).toBeGreaterThanOrEqual(
                timeoutMs + 5 * 60_000,
            );
        },
    );
});
