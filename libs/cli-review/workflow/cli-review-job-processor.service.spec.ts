import { ErrorClassification } from '@libs/core/workflow/domain/enums/error-classification.enum';
import { JobStatus } from '@libs/core/workflow/domain/enums/job-status.enum';
import { ClaimConflictError } from '@libs/core/workflow/domain/errors/claim-conflict.error';
import {
    CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
    buildStaleCliReviewError,
} from '@libs/core/workflow/infrastructure/stale-cli-review-sweeper.service';

import { CliReviewJobProcessorService } from './cli-review-job-processor.service';

jest.mock('@libs/core/log/logger', () => ({
    createLogger: jest.fn().mockReturnValue({
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

describe('CliReviewJobProcessorService', () => {
    const validPayload = {
        organizationAndTeamData: { organizationId: 'org-1', teamId: 'team-1' },
        input: { diff: 'diff --git a/a.ts b/a.ts' },
    };

    let jobRepository: {
        findOne: jest.Mock;
        update: jest.Mock;
    };
    let executeCliReviewUseCase: { execute: jest.Mock };
    let rateLimitGate: { check: jest.Mock };
    let processor: CliReviewJobProcessorService;

    beforeEach(() => {
        jobRepository = {
            findOne: jest.fn(),
            update: jest.fn().mockResolvedValue({ status: JobStatus.PROCESSING }),
        };
        executeCliReviewUseCase = {
            execute: jest.fn().mockResolvedValue({ issues: [] }),
        };
        rateLimitGate = {
            check: jest.fn().mockResolvedValue(undefined),
        };
        processor = new CliReviewJobProcessorService(
            jobRepository as any,
            executeCliReviewUseCase as any,
            rateLimitGate as any,
        );
    });

    it('skips a job that was already swept as stale without running the review', async () => {
        jobRepository.findOne.mockResolvedValue({
            id: 'job-1',
            correlationId: 'corr-1',
            status: JobStatus.FAILED,
            errorClassification: ErrorClassification.PERMANENT,
            lastError: buildStaleCliReviewError(
                CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
            ),
            payload: validPayload,
        });

        await processor.process('job-1');

        expect(rateLimitGate.check).not.toHaveBeenCalled();
        expect(jobRepository.update).not.toHaveBeenCalled();
        expect(executeCliReviewUseCase.execute).not.toHaveBeenCalled();
    });

    it.each([JobStatus.COMPLETED, JobStatus.CANCELLED])(
        'skips a job that is already %s without running the review again',
        async (terminalStatus) => {
            jobRepository.findOne.mockResolvedValue({
                id: 'job-terminal',
                correlationId: 'corr-terminal',
                status: terminalStatus,
                payload: validPayload,
            });

            await processor.process('job-terminal');

            expect(rateLimitGate.check).not.toHaveBeenCalled();
            expect(jobRepository.update).not.toHaveBeenCalled();
            expect(executeCliReviewUseCase.execute).not.toHaveBeenCalled();
        },
    );

    it('skips cleanly if the sweeper fails the job while rateLimitGate is running', async () => {
        jobRepository.findOne
            .mockResolvedValueOnce({
                id: 'job-2',
                correlationId: 'corr-2',
                status: JobStatus.PENDING,
                payload: validPayload,
            })
            .mockResolvedValueOnce({
                id: 'job-2',
                correlationId: 'corr-2',
                status: JobStatus.FAILED,
                errorClassification: ErrorClassification.PERMANENT,
                lastError: buildStaleCliReviewError(
                    CLI_CODE_REVIEW_STALE_TIMEOUT_MS,
                ),
                payload: validPayload,
            });
        jobRepository.update.mockResolvedValueOnce(null);

        await processor.process('job-2');

        expect(jobRepository.update).toHaveBeenCalledWith(
            'job-2',
            expect.objectContaining({ status: JobStatus.PROCESSING }),
            JobStatus.PENDING,
        );
        expect(executeCliReviewUseCase.execute).not.toHaveBeenCalled();
    });

    it('throws ClaimConflictError if another worker already transitioned the job to PROCESSING', async () => {
        jobRepository.findOne
            .mockResolvedValueOnce({
                id: 'job-3',
                correlationId: 'corr-3',
                status: JobStatus.PENDING,
                payload: validPayload,
            })
            .mockResolvedValueOnce({
                id: 'job-3',
                correlationId: 'corr-3',
                status: JobStatus.PROCESSING,
                payload: validPayload,
            });
        jobRepository.update.mockResolvedValueOnce(null);

        await expect(processor.process('job-3')).rejects.toBeInstanceOf(
            ClaimConflictError,
        );
        expect(executeCliReviewUseCase.execute).not.toHaveBeenCalled();
    });

    it('throws a changed-status error when the job transitions to a non-terminal, non-PROCESSING status before start', async () => {
        jobRepository.findOne
            .mockResolvedValueOnce({
                id: 'job-changed',
                correlationId: 'corr-changed',
                status: JobStatus.PENDING,
                payload: validPayload,
            })
            .mockResolvedValueOnce({
                id: 'job-changed',
                correlationId: 'corr-changed',
                status: JobStatus.FAILED,
                errorClassification: ErrorClassification.RETRYABLE,
                lastError: 'transient upstream error',
                payload: validPayload,
            });
        jobRepository.update.mockResolvedValueOnce(null);

        await expect(processor.process('job-changed')).rejects.toThrow(
            'changed status from PENDING to FAILED before start',
        );
        expect(executeCliReviewUseCase.execute).not.toHaveBeenCalled();
    });

    it('still executes normal retries for non-swept FAILED jobs', async () => {
        jobRepository.findOne
            .mockResolvedValueOnce({
                id: 'job-4',
                correlationId: 'corr-4',
                status: JobStatus.FAILED,
                errorClassification: ErrorClassification.RETRYABLE,
                lastError: 'Workflow job job-4 timeout after 1680000ms',
                payload: validPayload,
            })
            .mockResolvedValueOnce({
                id: 'job-4',
                correlationId: 'corr-4',
                status: JobStatus.PROCESSING,
                metadata: {},
            });

        await processor.process('job-4');

        expect(jobRepository.update).toHaveBeenCalledWith(
            'job-4',
            expect.objectContaining({ status: JobStatus.PROCESSING }),
            JobStatus.FAILED,
        );
        expect(jobRepository.update).toHaveBeenCalledWith(
            'job-4',
            expect.objectContaining({ status: JobStatus.COMPLETED }),
            JobStatus.PROCESSING,
        );
        expect(executeCliReviewUseCase.execute).toHaveBeenCalledTimes(1);
    });

    it('guards handleFailure and markCompleted updates with expectedStatus PROCESSING', async () => {
        jobRepository.findOne.mockResolvedValue({
            id: 'job-5',
            metadata: { existing: true },
        });

        await processor.markCompleted('job-5', { issues: [] });
        expect(jobRepository.update).toHaveBeenCalledWith(
            'job-5',
            expect.objectContaining({
                status: JobStatus.COMPLETED,
                metadata: { existing: true, result: { issues: [] } },
            }),
            JobStatus.PROCESSING,
        );

        await processor.handleFailure('job-5', new Error('provider error'));
        expect(jobRepository.update).toHaveBeenCalledWith(
            'job-5',
            expect.objectContaining({
                status: JobStatus.FAILED,
                lastError: 'provider error',
            }),
            JobStatus.PROCESSING,
        );
    });
});
