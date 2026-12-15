import { ErrorClassification } from '@libs/core/workflow/domain/enums/error-classification.enum';
import { JobStatus } from '@libs/core/workflow/domain/enums/job-status.enum';
import { WorkflowType } from '@libs/core/workflow/domain/enums/workflow-type.enum';

import {
    CLI_CODE_REVIEW_PROCESS_TIMEOUT_MS,
    CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
    STALE_CLI_REVIEW_LAST_ERROR_PREFIX,
    STALE_CLI_REVIEW_SWEEP_LOCK_KEY,
    StaleCliReviewSweeperService,
    buildStaleCliReviewError,
    isSweptStaleCliReview,
} from './stale-cli-review-sweeper.service';

jest.mock('@libs/core/log/logger', () => ({
    createLogger: jest.fn().mockReturnValue({
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

describe('StaleCliReviewSweeperService', () => {
    let jobRepository: {
        failStaleByWorkflowType: jest.Mock;
    };
    let lock: { release: jest.Mock };
    let distributedLockService: { acquire: jest.Mock };
    let service: StaleCliReviewSweeperService;

    beforeEach(() => {
        jobRepository = {
            failStaleByWorkflowType: jest.fn().mockResolvedValue([]),
        };
        lock = { release: jest.fn().mockResolvedValue(undefined) };
        distributedLockService = {
            acquire: jest.fn().mockResolvedValue(lock),
        };
        service = new StaleCliReviewSweeperService(
            jobRepository as any,
            distributedLockService as any,
        );
    });

    it('keeps the stale timeout strictly above the CLI_CODE_REVIEW process timeout', () => {
        expect(CLI_CODE_REVIEW_STALE_TIMEOUT_MS).toBeGreaterThan(
            CLI_CODE_REVIEW_PROCESS_TIMEOUT_MS,
        );
    });

    it('sweeps stale PENDING and PROCESSING CLI_CODE_REVIEW jobs with a distinct stale-worker error', async () => {
        jobRepository.failStaleByWorkflowType.mockResolvedValue([
            {
                uuid: 'cli-job-1',
                workflowType: WorkflowType.CLI_CODE_REVIEW,
                organizationId: 'org-1',
                startedAt: null,
            },
            {
                uuid: 'cli-job-2',
                workflowType: WorkflowType.CLI_CODE_REVIEW,
                organizationId: 'org-1',
                startedAt: new Date(Date.now() - 40 * 60_000),
            },
        ]);

        const sweptCount = await service.sweepStaleCliReviews('periodic');

        expect(sweptCount).toBe(2);
        expect(distributedLockService.acquire).toHaveBeenCalledWith(
            STALE_CLI_REVIEW_SWEEP_LOCK_KEY,
            expect.objectContaining({ ttl: expect.any(Number) }),
        );
        expect(jobRepository.failStaleByWorkflowType).toHaveBeenCalledTimes(1);

        const params = jobRepository.failStaleByWorkflowType.mock.calls[0][0];
        expect(params).toEqual({
            workflowType: WorkflowType.CLI_CODE_REVIEW,
            statuses: [JobStatus.PENDING, JobStatus.PROCESSING],
            olderThanMs: CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
            lastError: buildStaleCliReviewError(
                CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
            ),
            errorClassification: ErrorClassification.PERMANENT,
        });
        expect(
            params.lastError.startsWith(STALE_CLI_REVIEW_LAST_ERROR_PREFIX),
        ).toBe(true);
        // Must not share OutboxRelayService's 'Orphaned:' prefix (which feeds
        // its edge-triggered CODE_REVIEW job-loss counter).
        expect(params.lastError.startsWith('Orphaned:')).toBe(false);
        expect(lock.release).toHaveBeenCalledTimes(1);
    });

    it('runs a single startup sweep on bootstrap and ignores duplicate bootstrap calls', async () => {
        service.onApplicationBootstrap();
        service.onApplicationBootstrap();
        await new Promise((resolve) => setImmediate(resolve));

        expect(jobRepository.failStaleByWorkflowType).toHaveBeenCalledTimes(1);
        expect(lock.release).toHaveBeenCalledTimes(1);
    });

    it('does not sweep after onModuleDestroy', async () => {
        service.onModuleDestroy();

        service.onApplicationBootstrap();
        const count = await service.sweepStaleCliReviews('periodic');

        expect(count).toBe(0);
        expect(distributedLockService.acquire).not.toHaveBeenCalled();
        expect(jobRepository.failStaleByWorkflowType).not.toHaveBeenCalled();
    });

    it('skips sweeping when another replica holds the distributed lock', async () => {
        distributedLockService.acquire.mockResolvedValue(null);

        const count = await service.sweepStaleCliReviews('periodic');

        expect(count).toBe(0);
        expect(jobRepository.failStaleByWorkflowType).not.toHaveBeenCalled();
    });

    it('returns 0 without throwing when acquiring the lock fails', async () => {
        distributedLockService.acquire.mockRejectedValue(
            new Error('lock table unavailable'),
        );

        await expect(service.sweepStaleCliReviews('startup')).resolves.toBe(0);
        expect(jobRepository.failStaleByWorkflowType).not.toHaveBeenCalled();
    });

    it('releases the lock and returns 0 when the repository throws', async () => {
        jobRepository.failStaleByWorkflowType.mockRejectedValue(
            new Error('postgres timeout'),
        );

        await expect(service.sweepStaleCliReviews('periodic')).resolves.toBe(0);
        expect(lock.release).toHaveBeenCalledTimes(1);
    });

    it('executes sweepPeriodic through the same stale-CLI sweeper path', async () => {
        await service.sweepPeriodic();

        expect(jobRepository.failStaleByWorkflowType).toHaveBeenCalledTimes(1);
        expect(lock.release).toHaveBeenCalledTimes(1);
    });

    it('identifies swept stale CLI jobs without matching normal failed or active jobs', () => {
        expect(
            isSweptStaleCliReview({
                status: JobStatus.FAILED,
                errorClassification: ErrorClassification.PERMANENT,
                lastError: buildStaleCliReviewError(
                    CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
                ),
            }),
        ).toBe(true);

        expect(
            isSweptStaleCliReview({
                status: JobStatus.FAILED,
                errorClassification: ErrorClassification.RETRYABLE,
                lastError: 'Workflow job timeout after 1680000ms',
            }),
        ).toBe(false);

        expect(
            isSweptStaleCliReview({
                status: JobStatus.FAILED,
                errorClassification: ErrorClassification.PERMANENT,
                lastError: 'Upstream provider 500',
            }),
        ).toBe(false);

        expect(
            isSweptStaleCliReview({
                status: JobStatus.PENDING,
                errorClassification: null,
                lastError: null,
            }),
        ).toBe(false);
    });
});
