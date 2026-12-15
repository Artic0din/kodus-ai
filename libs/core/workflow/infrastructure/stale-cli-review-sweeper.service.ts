import {
    Inject,
    Injectable,
    OnApplicationBootstrap,
    OnModuleDestroy,
} from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';

import {
    cronRunGate,
    GatedCron,
} from '@libs/core/infrastructure/services/cron-run-gate';
import { createLogger } from '@libs/core/log/logger';
import {
    IWorkflowJobRepository,
    WORKFLOW_JOB_REPOSITORY_TOKEN,
} from '@libs/core/workflow/domain/contracts/workflow-job.repository.contract';
import { ErrorClassification } from '@libs/core/workflow/domain/enums/error-classification.enum';
import { JobStatus } from '@libs/core/workflow/domain/enums/job-status.enum';
import { WorkflowType } from '@libs/core/workflow/domain/enums/workflow-type.enum';

import {
    DistributedLock,
    DistributedLockService,
} from './distributed-lock.service';

/**
 * Execution timeout enforced by JobProcessorRouterService for CLI_CODE_REVIEW.
 * Shared here so the sweeper window stays mechanically above the live timeout
 * without pulling processor dependencies into this module.
 */
export const CLI_CODE_REVIEW_PROCESS_TIMEOUT_MS = 28 * 60 * 1000; // 28 min

/**
 * Headroom above the execution timeout for cleanup and clock skew.
 * Matches WorkflowJobConsumer.resolveClaimTimeoutMinutes (35 min total) and
 * sits above the CLI client/API 30-min wait cap so a healthy active job or
 * still-waited pending job is never swept.
 */
export const CLI_CODE_REVIEW_STALE_GRACE_MS = 7 * 60 * 1000; // 7 min
export const CLI_CODE_REVIEW_STALE_TIMEOUT_MS =
    CLI_CODE_REVIEW_PROCESS_TIMEOUT_MS + CLI_CODE_REVIEW_STALE_GRACE_MS; // 35 min

export const STALE_CLI_REVIEW_SWEEP_LOCK_KEY =
    'CRON:WORKFLOW:STALE_CLI_REVIEW_SWEEPER';

/**
 * Distinct from OutboxRelayService's `Orphaned:` prefix so swept CLI jobs do
 * not skew the edge-triggered CODE_REVIEW job-loss alert window, and so
 * CliReviewJobProcessorService can skip late redeliveries of swept jobs
 * without interfering with normal retries.
 */
export const STALE_CLI_REVIEW_LAST_ERROR_PREFIX = 'Stale CLI review:';

const STALE_CLI_REVIEW_SWEEP_LOCK_TTL_MS = 4 * 60 * 1000; // 4 min (< 5 min cron)

const STALE_CLI_REVIEW_STATUSES: JobStatus[] = [
    JobStatus.PENDING,
    JobStatus.PROCESSING,
];

export function buildStaleCliReviewError(timeoutMs: number): string {
    const timeoutMinutes = Math.round(timeoutMs / 60_000);
    return `${STALE_CLI_REVIEW_LAST_ERROR_PREFIX} CLI_CODE_REVIEW job exceeded ${timeoutMinutes}min without completion (worker crashed, restarted, or consumer stalled). Swept to FAILED; please re-run the CLI review.`;
}

export function isSweptStaleCliReview(job: {
    status?: JobStatus;
    errorClassification?: ErrorClassification | null;
    lastError?: string | null;
}): boolean {
    return (
        job.status === JobStatus.FAILED &&
        job.errorClassification === ErrorClassification.PERMANENT &&
        typeof job.lastError === 'string' &&
        job.lastError.startsWith(STALE_CLI_REVIEW_LAST_ERROR_PREFIX)
    );
}

/**
 * Sweeps stale CLI_CODE_REVIEW jobs left in PENDING or PROCESSING after an
 * ungraceful worker crash/restart or stalled consumer.
 *
 * The general workflow reaper (OutboxRelayService.reapStaleProcessingJobs)
 * waits 180 min (to sit above CODE_REVIEW's 105-min timeout) and never touches
 * PENDING rows. Running this dedicated sweeper on worker startup and every
 * 5 minutes transitions orphaned CLI_CODE_REVIEW jobs to FAILED promptly once
 * they age past CLI_CODE_REVIEW_STALE_TIMEOUT_MS without racing active jobs.
 */
@Injectable()
export class StaleCliReviewSweeperService
    implements OnApplicationBootstrap, OnModuleDestroy
{
    private readonly logger = createLogger(StaleCliReviewSweeperService.name);
    private isDestroyed = false;
    private startupSweepStarted = false;

    constructor(
        @Inject(WORKFLOW_JOB_REPOSITORY_TOKEN)
        private readonly jobRepository: IWorkflowJobRepository,
        private readonly distributedLockService: DistributedLockService,
    ) {}

    onApplicationBootstrap(): void {
        if (this.startupSweepStarted || this.isDestroyed) {
            return;
        }
        this.startupSweepStarted = true;

        void cronRunGate.run(() => this.sweepStaleCliReviews('startup'));
    }

    onModuleDestroy(): void {
        this.isDestroyed = true;
    }

    @GatedCron(CronExpression.EVERY_5_MINUTES, {
        name: 'workflow-stale-cli-review-sweeper',
    })
    async sweepPeriodic(): Promise<void> {
        await this.sweepStaleCliReviews('periodic');
    }

    async sweepStaleCliReviews(
        trigger: 'startup' | 'periodic' = 'periodic',
    ): Promise<number> {
        if (this.isDestroyed) {
            return 0;
        }

        const lock = await this.acquireLock();
        if (!lock) {
            return 0;
        }

        try {
            const swept =
                (await this.jobRepository.failStaleByWorkflowType?.({
                    workflowType: WorkflowType.CLI_CODE_REVIEW,
                    statuses: STALE_CLI_REVIEW_STATUSES,
                    olderThanMs: CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
                    lastError: buildStaleCliReviewError(
                        CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
                    ),
                    errorClassification: ErrorClassification.PERMANENT,
                })) ?? [];

            if (swept.length > 0) {
                this.logger.warn({
                    message: `Swept ${swept.length} stale CLI_CODE_REVIEW workflow jobs`,
                    context: StaleCliReviewSweeperService.name,
                    metadata: {
                        trigger,
                        sweptCount: swept.length,
                        staleTimeoutMinutes: Math.round(
                            CLI_CODE_REVIEW_STALE_TIMEOUT_MS / 60_000,
                        ),
                        jobs: swept.map((job) => ({
                            jobId: job.uuid,
                            organizationId: job.organizationId,
                            startedAt: job.startedAt,
                        })),
                    },
                });
            }

            return swept.length;
        } catch (error) {
            this.logger.error({
                message: 'Failed to sweep stale CLI_CODE_REVIEW workflow jobs',
                context: StaleCliReviewSweeperService.name,
                error: error instanceof Error ? error : undefined,
                metadata: { trigger },
            });
            return 0;
        } finally {
            await this.releaseLock(lock);
        }
    }

    private async acquireLock(): Promise<DistributedLock | null> {
        try {
            return await this.distributedLockService.acquire(
                STALE_CLI_REVIEW_SWEEP_LOCK_KEY,
                { ttl: STALE_CLI_REVIEW_SWEEP_LOCK_TTL_MS },
            );
        } catch (error) {
            this.logger.error({
                message: `Failed to acquire lock: ${STALE_CLI_REVIEW_SWEEP_LOCK_KEY}`,
                context: StaleCliReviewSweeperService.name,
                error: error instanceof Error ? error : undefined,
            });
            return null;
        }
    }

    private async releaseLock(lock: DistributedLock): Promise<void> {
        try {
            await lock.release();
        } catch (error) {
            this.logger.error({
                message: 'Failed to release stale CLI review sweeper lock',
                context: StaleCliReviewSweeperService.name,
                error: error instanceof Error ? error : undefined,
            });
        }
    }
}
