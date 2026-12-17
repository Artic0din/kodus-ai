import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../services/review.service.js', () => ({
    reviewService: { triggerBusinessValidation: vi.fn() },
}));

vi.mock('../../../services/git.service.js', () => ({
    gitService: {
        setVerbose: vi.fn(),
        getWorkingTreeDiff: vi.fn(),
        extractOrgRepo: vi.fn(),
    },
}));

import { reviewService } from '../../../services/review.service.js';
import { gitService } from '../../../services/git.service.js';
import { CliExitError } from '../../../utils/cli-exit.js';
import { BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE } from '../business-validation-failure.js';
import { createPrCommand } from '../command.js';

const verdict = {
    status: 'issues_found',
    passed: false,
    tasks: [
        {
            tracker: 'Azure DevOps',
            id: 'AB#8',
            requirements: [
                {
                    requirement: 'Defaults to comfortable',
                    source: 'AC #2',
                    state: 'missing',
                    evidence: [{ file: 'src/settings/density.ts', line: 6 }],
                    action: 'Change the default to "comfortable".',
                    confidence: 'high',
                },
            ],
            outOfScope: [],
        },
    ],
};

const response = {
    accepted: true,
    mode: 'local_diff' as const,
    command: '@kody -v business-logic AB#8',
    repositoryName: 'acme/notes',
    taskReference: 'AB#8',
    result: 'AB#8 · Compact density toggle\n  MISSING        AC #2 Defaults to comfortable\n\nstatus: issues_found (--format json for the full verdict)',
    verdict,
};

// The global options `kodus` declares (src/cli.ts).
function program(): Command {
    return new Command()
        .exitOverride()
        .option('-f, --format <format>', 'Output format', 'terminal')
        .option('-o, --output <file>', 'Output file')
        .option('-q, --quiet', 'Quiet mode', false)
        .option('--agent', 'Agent mode')
        .addCommand(createPrCommand());
}

async function run(
    args: string[],
    options = ['--task-id', 'AB#8'],
): Promise<string> {
    const writes: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        writes.push(String(chunk));
        return true;
    });
    vi.spyOn(console, 'log').mockImplementation((...parts) => {
        writes.push(`${parts.join(' ')}\n`);
    });
    await program().parseAsync([
        'node',
        'kodus',
        ...args,
        'pr',
        'business-validation',
        ...options,
    ]);
    return writes.join('');
}

describe('kodus pr business-validation', () => {
    beforeEach(() => {
        vi.mocked(gitService.getWorkingTreeDiff).mockResolvedValue(
            'diff --git a/x.ts b/x.ts\n+const x = 1;\n',
        );
        vi.mocked(gitService.extractOrgRepo).mockResolvedValue({
            org: 'acme',
            repo: 'notes',
        } as never);
        vi.mocked(reviewService.triggerBusinessValidation).mockResolvedValue(
            response as never,
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('prints the structured verdict with --format json', async () => {
        const output = await run(['--format', 'json']);

        expect(JSON.parse(output)).toEqual({
            command: response.command,
            repository: 'acme/notes',
            task: 'AB#8',
            ...verdict,
        });
    });

    it('reads --format json after the subcommand too, as the docs write it', async () => {
        const writes: string[] = [];
        vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
            writes.push(String(chunk));
            return true;
        });
        await program().parseAsync([
            'node',
            'kodus',
            'pr',
            'business-validation',
            '--task-id',
            'AB#8',
            '--format',
            'json',
        ]);

        expect(JSON.parse(writes.join(''))).toMatchObject({
            task: 'AB#8',
            status: 'issues_found',
        });
    });

    it('wraps the same verdict in the agent envelope with --agent', async () => {
        const output = JSON.parse(await run(['--agent']));

        expect(output).toMatchObject({
            ok: true,
            command: 'pr business-validation',
            data: { status: 'issues_found', passed: false, task: 'AB#8' },
            error: null,
        });
        expect(output.data.tasks[0].requirements[0]).toMatchObject({
            state: 'missing',
            action: 'Change the default to "comfortable".',
        });
    });

    it('falls back to the text verdict when the server sends no structured one', async () => {
        vi.mocked(reviewService.triggerBusinessValidation).mockResolvedValue({
            ...response,
            verdict: undefined,
        } as never);

        const output = JSON.parse(await run(['--format', 'json']));

        expect(output).toMatchObject({ task: 'AB#8', result: response.result });
    });

    it('reports a failure as an agent error envelope and exits non-zero', async () => {
        vi.mocked(reviewService.triggerBusinessValidation).mockRejectedValue(
            new Error('Task AB#8 was not found'),
        );
        const writes: string[] = [];
        vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
            writes.push(String(chunk));
            return true;
        });

        await expect(
            program().parseAsync([
                'node',
                'kodus',
                '--agent',
                'pr',
                'business-validation',
                '--task-id',
                'AB#8',
            ]),
        ).rejects.toBeInstanceOf(CliExitError);
        expect(JSON.parse(writes.join(''))).toMatchObject({
            ok: false,
            error: { message: 'Task AB#8 was not found' },
        });
    });

    it('prints a dry run as JSON in structured mode, without calling the API', async () => {
        vi.mocked(reviewService.triggerBusinessValidation).mockClear();
        const output = JSON.parse(
            await run(['--format', 'json'], ['--task-id', 'AB#8', '--dry-run']),
        );

        expect(output).toMatchObject({
            dryRun: true,
            payload: { repository: 'acme/notes', taskId: 'AB#8' },
        });
        expect(reviewService.triggerBusinessValidation).not.toHaveBeenCalled();

        const agent = JSON.parse(
            await run(['--agent'], ['--task-id', 'AB#8', '--dry-run']),
        );
        expect(agent).toMatchObject({ ok: true, data: { dryRun: true } });
    });

    it('keeps the terminal text by default', async () => {
        const output = await run([]);

        expect(output).toContain(
            'MISSING        AC #2 Defaults to comfortable',
        );
        expect(() => JSON.parse(output)).toThrow();
    });

    describe('when validation is skipped', () => {
        const url = 'https://tracker.example.invalid/issues/42';
        const message = "This pull request doesn't reference a task.";
        const skipped = {
            ...response,
            command: `@kody -v business-logic ${url}`,
            taskReference: url,
            result: message,
            verdict: {
                status: 'skipped' as const,
                reason: 'no_reference',
                message,
                passed: false,
                tasks: [],
            },
        };

        it('explains that an explicit task URL was unrecognized', async () => {
            vi.mocked(
                reviewService.triggerBusinessValidation,
            ).mockResolvedValue(skipped);

            const output = await run([], ['--task-url', url]);

            expect(output).toContain(
                'did not recognize the URL supplied with --task-url',
            );
            expect(output).not.toContain(message);
        });

        it('keeps the original message when no task was supplied', async () => {
            vi.mocked(
                reviewService.triggerBusinessValidation,
            ).mockResolvedValue({
                ...skipped,
                command: '@kody -v business-logic',
                taskReference: undefined,
            });

            expect(await run([], [])).toContain(message);
        });

        it('preserves the JSON verdict for an unrecognized URL', async () => {
            vi.mocked(
                reviewService.triggerBusinessValidation,
            ).mockResolvedValue(skipped);

            const output = await run(['--format', 'json'], ['--task-url', url]);

            expect(JSON.parse(output)).toEqual({
                command: skipped.command,
                repository: skipped.repositoryName,
                task: url,
                ...skipped.verdict,
            });
        });

        it('keeps other skip reasons for explicit URLs', async () => {
            const result = 'The tracker is unavailable.';
            vi.mocked(
                reviewService.triggerBusinessValidation,
            ).mockResolvedValue({
                ...skipped,
                result,
                verdict: {
                    ...skipped.verdict,
                    reason: 'tracker_unavailable',
                    message: result,
                },
            });

            expect(await run([], ['--task-url', url])).toContain(result);
        });
    });
});

const PROCESSING_ERROR_TEXT = `❌ **Error processing validation**\n\n${BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE}`;

const compliantVerdict = {
    status: 'compliant' as const,
    passed: true,
    tasks: [
        {
            tracker: 'Azure DevOps',
            id: 'AB#8',
            requirements: [
                {
                    requirement: 'Defaults to comfortable',
                    source: 'AC #2',
                    state: 'met',
                    evidence: [{ file: 'src/settings/density.ts', line: 6 }],
                    confidence: 'high',
                },
            ],
            outOfScope: [],
        },
    ],
};

const compliantResponse = {
    ...response,
    result: 'AB#8 · Compact density toggle\n  MET            AC #2 Defaults to comfortable\n\nstatus: compliant (--format json for the full verdict)',
    verdict: compliantVerdict,
};

const processingResponse = {
    ...response,
    result: PROCESSING_ERROR_TEXT,
    verdict: {
        status: 'skipped' as const,
        passed: false,
        reason: 'judge_failed',
        message: PROCESSING_ERROR_TEXT,
        tasks: [],
    },
    error: {
        code: 'processing_error' as const,
        message: BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
    },
};

/** Only the structured API field; no judge_failed reason and no error prose. */
const structuredOnlyProcessingResponse = {
    ...response,
    result: 'AB#8 · Compact density toggle\n  MET            AC #2 Defaults to comfortable\n\nstatus: incomplete (--format json for the full verdict)',
    verdict: {
        status: 'incomplete' as const,
        passed: false,
        tasks: [],
        notJudged: [{ tracker: 'Linear', id: 'KOD-2' }],
    },
    error: {
        code: 'processing_error' as const,
        message: BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
    },
};

const malformedProcessingResponse = {
    ...response,
    result: PROCESSING_ERROR_TEXT,
    verdict: undefined,
    error: undefined,
};

async function capture(
    args: string[],
    options = ['--task-id', 'AB#8'],
): Promise<{
    stdout: string;
    visible: string;
    exit?: CliExitError;
}> {
    const stdout: string[] = [];
    const visible: string[] = [];
    const push = (target: string[]) => (chunk: unknown) => {
        const text = String(chunk);
        target.push(text);
        visible.push(text);
        return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(push(stdout) as never);
    vi.spyOn(process.stderr, 'write').mockImplementation(
        push(visible) as never,
    );
    vi.spyOn(console, 'log').mockImplementation((...parts) => {
        visible.push(`${parts.join(' ')}\n`);
    });
    vi.spyOn(console, 'error').mockImplementation((...parts) => {
        visible.push(`${parts.join(' ')}\n`);
    });

    let exit: CliExitError | undefined;
    try {
        await program().parseAsync([
            'node',
            'kodus',
            ...args,
            'pr',
            'business-validation',
            ...options,
        ]);
    } catch (error) {
        if (error instanceof CliExitError) {
            exit = error;
        } else {
            throw error;
        }
    }

    return { stdout: stdout.join(''), visible: visible.join(''), exit };
}

describe('business validation outcomes', () => {
    beforeEach(() => {
        vi.mocked(gitService.getWorkingTreeDiff).mockResolvedValue(
            'diff --git a/x.ts b/x.ts\n+const x = 1;\n',
        );
        vi.mocked(gitService.extractOrgRepo).mockResolvedValue({
            org: 'acme',
            repo: 'notes',
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('processing errors', () => {
        it.each([
            ['structured error', processingResponse],
            ['structured error alone', structuredOnlyProcessingResponse],
            ['malformed result text', malformedProcessingResponse],
        ])(
            'fails a %s in human mode without saying the check completed',
            async (_label, body) => {
                vi.mocked(
                    reviewService.triggerBusinessValidation,
                ).mockResolvedValue(body as never);

                const { visible, exit } = await capture([]);

                expect(exit?.exitCode).toBe(1);
                expect(visible).toContain(
                    BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
                );
                expect(visible).not.toContain('Business validation completed.');
            },
        );

        it.each([
            ['--format json', ['--format', 'json']],
            ['--agent', ['--agent']],
        ])('returns an error envelope for %s', async (_label, args) => {
            vi.mocked(
                reviewService.triggerBusinessValidation,
            ).mockResolvedValue(processingResponse as never);

            const { stdout, exit } = await capture(args);

            expect(exit?.exitCode).toBe(1);
            expect(JSON.parse(stdout)).toMatchObject({
                ok: false,
                command: 'pr business-validation',
                data: null,
                error: {
                    code: 'VALIDATION_PROCESSING_FAILED',
                    message: BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
                    details: {
                        code: 'processing_error',
                        reason: 'judge_failed',
                    },
                },
            });
        });

        it.each([
            ['--format json', ['--format', 'json']],
            ['--agent', ['--agent']],
        ])(
            'fails from error.code alone in %s, without judge_failed or error prose',
            async (_label, args) => {
                vi.mocked(
                    reviewService.triggerBusinessValidation,
                ).mockResolvedValue(structuredOnlyProcessingResponse as never);

                const { stdout, exit } = await capture(args);

                expect(exit?.exitCode).toBe(1);
                expect(JSON.parse(stdout)).toMatchObject({
                    ok: false,
                    error: {
                        code: 'VALIDATION_PROCESSING_FAILED',
                        message: BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
                        details: { code: 'processing_error' },
                    },
                });
                expect(JSON.parse(stdout).error.details.reason).toBeUndefined();
            },
        );

        it('returns an error envelope for malformed text in json and agent mode', async () => {
            for (const args of [['--format', 'json'], ['--agent']]) {
                vi.mocked(
                    reviewService.triggerBusinessValidation,
                ).mockResolvedValue(malformedProcessingResponse as never);

                const { stdout, exit } = await capture(args);

                expect(exit?.exitCode).toBe(1);
                expect(JSON.parse(stdout)).toMatchObject({
                    ok: false,
                    error: {
                        code: 'VALIDATION_PROCESSING_FAILED',
                        message: BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
                    },
                });
            }
        });
    });

    describe('a real noncompliance', () => {
        beforeEach(() => {
            vi.mocked(
                reviewService.triggerBusinessValidation,
            ).mockResolvedValue(response as never);
        });

        it('prints the gap in human mode and exits 0', async () => {
            const { visible, exit } = await capture([]);

            expect(exit).toBeUndefined();
            expect(visible).toContain(
                'MISSING        AC #2 Defaults to comfortable',
            );
            expect(visible).not.toContain(
                BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
            );
        });

        it('prints the verdict as json', async () => {
            const { stdout, exit } = await capture(['--format', 'json']);

            expect(exit).toBeUndefined();
            expect(JSON.parse(stdout)).toMatchObject({
                status: 'issues_found',
                passed: false,
            });
        });

        it('wraps the verdict in a success envelope for agents', async () => {
            const { stdout, exit } = await capture(['--agent']);

            expect(exit).toBeUndefined();
            expect(JSON.parse(stdout)).toMatchObject({
                ok: true,
                error: null,
                data: { status: 'issues_found', passed: false },
            });
        });
    });

    describe('a compliant result', () => {
        beforeEach(() => {
            vi.mocked(
                reviewService.triggerBusinessValidation,
            ).mockResolvedValue(compliantResponse as never);
        });

        it('prints the met requirement in human mode and exits 0', async () => {
            const { visible, exit } = await capture([]);

            expect(exit).toBeUndefined();
            expect(visible).toContain(
                'MET            AC #2 Defaults to comfortable',
            );
            expect(visible).toContain('Business validation completed.');
            expect(visible).not.toContain(
                BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
            );
        });

        it('prints the verdict as json', async () => {
            const { stdout, exit } = await capture(['--format', 'json']);

            expect(exit).toBeUndefined();
            expect(JSON.parse(stdout)).toMatchObject({
                status: 'compliant',
                passed: true,
            });
        });

        it('wraps the verdict in a success envelope for agents', async () => {
            const { stdout, exit } = await capture(['--agent']);

            expect(exit).toBeUndefined();
            expect(JSON.parse(stdout)).toMatchObject({
                ok: true,
                error: null,
                data: { status: 'compliant', passed: true },
            });
        });
    });

    it('does not fail a finished verdict that mentions the processing-error phrase', async () => {
        vi.mocked(reviewService.triggerBusinessValidation).mockResolvedValue({
            ...response,
            result: `MISSING a requirement\n${PROCESSING_ERROR_TEXT}`,
        } as never);

        const { exit, stdout } = await capture(['--format', 'json']);

        expect(exit).toBeUndefined();
        expect(JSON.parse(stdout)).toMatchObject({ status: 'issues_found' });
    });

    it('does not fail a text-only result that only mentions the processing-error phrase', async () => {
        vi.mocked(reviewService.triggerBusinessValidation).mockResolvedValue({
            ...response,
            result: `MISSING a requirement. Note: do not show "${BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE}" to users.`,
            verdict: undefined,
            error: undefined,
        } as never);

        const { exit, stdout } = await capture(['--format', 'json']);

        expect(exit).toBeUndefined();
        expect(JSON.parse(stdout)).toMatchObject({
            task: 'AB#8',
            result: expect.stringContaining('MISSING a requirement'),
        });
    });
});
