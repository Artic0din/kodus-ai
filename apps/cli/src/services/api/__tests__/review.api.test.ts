import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealReviewApi } from '../review.api.js';
import { CommandError } from '../../../utils/command-errors.js';
import { setCliOutputMode } from '../../../utils/logger.js';

const DIFF_MARKER = 'DIFF_MARKER_7f3a9c';
const AUTH_MARKER = 'kodus_auth_marker_7f3a9c';
const STATUS_BODY_MARKER = 'STATUS_BODY_MARKER_7f3a9c';
const RESULT_MARKER = 'RESULT_MARKER_7f3a9c';

function installInstantPollClock(): void {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const realSetTimeout = globalThis.setTimeout.bind(globalThis);
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
    ) => {
        now += typeof timeout === 'number' ? timeout : 0;
        return realSetTimeout(handler, 0, ...(args as []));
    }) as typeof setTimeout);
}

describe('RealReviewApi', () => {
    afterEach(() => {
        setCliOutputMode({ quiet: false, verbose: false });
        vi.restoreAllMocks();
    });

    it('fails fast with REVIEW_TOO_LARGE before submitting an oversized payload', async () => {
        // Working-tree reviews inline full file contents, so a large
        // changeset can produce a body bigger than the API accepts. The CLI
        // must reject it client-side instead of letting a gateway/WAF turn
        // it into an opaque 403.
        const requestWithRetry = vi.fn();

        const oversizedDiff = 'd'.repeat(20 * 1024 * 1024 + 1);

        const api = new RealReviewApi(requestWithRetry);

        await expect(
            api.analyze(oversizedDiff, 'kodus_team_key'),
        ).rejects.toEqual(
            expect.objectContaining({
                name: 'CommandError',
                code: 'REVIEW_TOO_LARGE',
            } satisfies Partial<CommandError>),
        );

        expect(requestWithRetry).not.toHaveBeenCalled();
    });

    it('rejects an oversized serialized body even when the diff is under the character cap', async () => {
        // The DTO caps the raw diff by character count (@MaxLength 20M), not
        // by serialized bytes. A small diff with a large config.files (inlined
        // working-tree content) can still push the request body past the
        // server's 25mb body parser — guard on that separately.
        const requestWithRetry = vi.fn();

        const diff = 'd'.repeat(1024 * 1024);
        const config = {
            files: Array.from({ length: 30 }, (_, i) => ({
                path: `big${i}.txt`,
                content: 'c'.repeat(1024 * 1024),
                status: 'modified' as const,
                diff: '+1',
            })),
        };

        const api = new RealReviewApi(requestWithRetry);

        await expect(
            api.analyze(diff, 'kodus_team_key', config),
        ).rejects.toEqual(
            expect.objectContaining({
                name: 'CommandError',
                code: 'REVIEW_TOO_LARGE',
            } satisfies Partial<CommandError>),
        );

        expect(requestWithRetry).not.toHaveBeenCalled();
    });

    it('uses bearer auth without a teamId query for analyze with user token', async () => {
        // Personal tokens hit /cli/review with no teamId — the backend
        // resolves the team via findFirstCreatedTeam(orgId) from the JWT
        // claims. Sending the JWT's organizationId as a `teamId` query
        // param (the previous behavior) was a misuse of the parameter and
        // only worked because of a downstream fallback.
        const requestWithRetry = vi.fn().mockResolvedValue({
            summary: 'ok',
            issues: [],
            filesAnalyzed: 0,
            duration: 0,
        });

        const payload = Buffer.from(
            JSON.stringify({ organizationId: 'team-1' }),
        ).toString('base64url');
        const token = `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`;

        const api = new RealReviewApi(requestWithRetry);
        await api.analyze('diff --git a/file b/file', token);

        expect(requestWithRetry).toHaveBeenCalledWith('/cli/review', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'X-Kodus-Async': '1',
            },
            body: JSON.stringify({
                diff: 'diff --git a/file b/file',
                config: undefined,
            }),
        });
    });

    it('uses X-Team-Key for pull request suggestions with team key auth', async () => {
        const requestWithRetry = vi.fn().mockResolvedValue({
            summary: 'ok',
            issues: [],
            filesAnalyzed: 0,
            duration: 0,
        });

        const api = new RealReviewApi(requestWithRetry);
        await api.getPullRequestSuggestions('kodus_team_key', {
            prUrl: 'https://github.com/acme/repo/pull/1',
            severity: 'high',
        });

        expect(requestWithRetry).toHaveBeenCalledWith(
            '/pull-requests/suggestions?prUrl=https%3A%2F%2Fgithub.com%2Facme%2Frepo%2Fpull%2F1&severity=high',
            {
                headers: {
                    'X-Team-Key': 'kodus_team_key',
                },
            },
        );
    });

    it('serializes only provided fields for business validation', async () => {
        const requestWithRetry = vi.fn().mockResolvedValue({
            status: 'ok',
        });

        const api = new RealReviewApi(requestWithRetry);
        await api.triggerBusinessValidation('kodus_team_key', {
            repository: 'kodustech/cli',
            taskId: 'TASK-1',
        });

        expect(requestWithRetry).toHaveBeenCalledWith(
            '/cli/business-validation',
            {
                method: 'POST',
                headers: {
                    'X-Team-Key': 'kodus_team_key',
                },
                body: JSON.stringify({
                    repository: 'kodustech/cli',
                    taskId: 'TASK-1',
                }),
            },
        );
    });

    it('reports periodic verbose progress while a review job stays pending, then completes without leaking the request', async () => {
        setCliOutputMode({ quiet: false, verbose: true });
        installInstantPollClock();
        const errorSpy = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {});

        const pending = {
            jobId: 'job-1',
            status: 'PENDING' as const,
            createdAt: '2020-01-01T00:00:00.000Z',
            publicDiff: STATUS_BODY_MARKER,
        };
        const processing = {
            jobId: 'job-1',
            status: 'PROCESSING' as const,
            createdAt: '2020-01-01T00:00:00.000Z',
            startedAt: '2020-01-01T00:00:01.000Z',
        };
        const completed = {
            jobId: 'job-1',
            status: 'COMPLETED' as const,
            createdAt: '2020-01-01T00:00:00.000Z',
            startedAt: '2020-01-01T00:00:01.000Z',
            result: {
                summary: RESULT_MARKER,
                issues: [],
                filesAnalyzed: 1,
                duration: 4,
            },
        };
        // Poll sleeps are 1s, 2s, 4s, then 5s. Elapsed at each status read:
        // 1s, 3s, 7s, 12s, 17s, 22s, 27s. Heartbeat is 15s, so queued logs
        // at 1s and 17s, then executing, then completed.
        const polls = [
            pending,
            pending,
            pending,
            pending,
            pending,
            processing,
            completed,
        ];
        let pollIndex = 0;
        const requestWithRetry = vi.fn(
            async (endpoint: string, _options?: RequestInit) => {
                if (endpoint === '/cli/review') {
                    return { jobId: 'job-1', status: 'PENDING' };
                }
                const response = polls[pollIndex];
                pollIndex += 1;
                if (!response) {
                    throw new Error(`unexpected poll ${pollIndex}`);
                }
                return response;
            },
        );

        const api = new RealReviewApi(requestWithRetry);
        const result = await api.analyze(DIFF_MARKER, AUTH_MARKER);

        expect(result.summary).toBe(RESULT_MARKER);
        const sent = JSON.stringify(requestWithRetry.mock.calls);
        expect(sent).toContain(DIFF_MARKER);
        expect(sent).toContain(AUTH_MARKER);

        const lines = errorSpy.mock.calls.map((call) =>
            call.map((part) => String(part)).join(' '),
        );
        const progress = lines.filter((line) => line.includes('CLI review'));
        expect(progress).toEqual([
            '[verbose] CLI review queued (PENDING), elapsed 1s',
            '[verbose] CLI review queued (PENDING), elapsed 17s',
            '[verbose] CLI review executing (PROCESSING), elapsed 22s',
            '[verbose] CLI review completed (COMPLETED), elapsed 27s',
        ]);
        const logged = lines.join('\n');
        expect(logged).not.toContain(DIFF_MARKER);
        expect(logged).not.toContain(AUTH_MARKER);
        expect(logged).not.toContain(STATUS_BODY_MARKER);
        expect(logged).not.toContain(RESULT_MARKER);
    });
});
