import { AutomationStatus } from '@libs/automation/domain/automation/enum/automation-status';
import { CodeReviewExecutionService } from './codeReviewExecution.service';
import { AutomationExecutionService } from './automationExecution.service';
import { CodeReviewExecutionRepository } from '../repositories/codeReviewExecution.repository';

describe('CodeReviewExecutionService — monotonic non-regression', () => {
    const makeService = () => {
        const repository = {
            create: jest.fn(),
            update: jest.fn(),
            find: jest.fn(),
            findOne: jest.fn(),
            findManyByAutomationExecutionIds: jest.fn(),
            delete: jest.fn(),
            existsByAutomationExecutionAndStageStatus: jest.fn(),
        };
        const service = new CodeReviewExecutionService(repository as any);
        return { service, repository };
    };

    it.each([
        AutomationStatus.SUCCESS,
        AutomationStatus.ERROR,
        AutomationStatus.PARTIAL_ERROR,
        AutomationStatus.SKIPPED,
    ])(
        'never overwrites a %s row back to IN_PROGRESS',
        async (terminalStatus) => {
            const { service, repository } = makeService();
            const existing = { uuid: 'log-1', status: terminalStatus };
            repository.findOne.mockResolvedValue(existing);

            const result = await service.updateById('log-1', {
                status: AutomationStatus.IN_PROGRESS,
                message: 'late investigating event',
            });

            expect(result).toBe(existing);
            expect(repository.update).not.toHaveBeenCalled();
        },
    );

    it('applies a status guard when updating an IN_PROGRESS row to IN_PROGRESS', async () => {
        const { service, repository } = makeService();
        repository.findOne.mockResolvedValue({
            uuid: 'log-1',
            status: AutomationStatus.IN_PROGRESS,
        });
        repository.update.mockResolvedValue({
            uuid: 'log-1',
            status: AutomationStatus.IN_PROGRESS,
        });

        await service.updateById('log-1', {
            status: AutomationStatus.IN_PROGRESS,
            message: 'step 5',
        });

        expect(repository.update).toHaveBeenCalledWith(
            { uuid: 'log-1', status: AutomationStatus.IN_PROGRESS },
            { status: AutomationStatus.IN_PROGRESS, message: 'step 5' },
        );
    });

    it('updates directly when transitioning to a terminal status', async () => {
        const { service, repository } = makeService();
        const finishedAt = new Date();
        repository.update.mockResolvedValue({
            uuid: 'log-1',
            status: AutomationStatus.SUCCESS,
            finishedAt,
        });

        await service.updateById('log-1', {
            status: AutomationStatus.SUCCESS,
            finishedAt,
        });

        expect(repository.findOne).not.toHaveBeenCalled();
        expect(repository.update).toHaveBeenCalledWith(
            { uuid: 'log-1' },
            { status: AutomationStatus.SUCCESS, finishedAt },
        );
    });

    it('returns null without writing when findOne returns null on non-terminal update', async () => {
        const { service, repository } = makeService();
        repository.findOne.mockResolvedValue(null);

        const result = await service.updateById('log-missing', {
            status: AutomationStatus.IN_PROGRESS,
            message: 'step 1',
        });

        expect(result).toBeNull();
        expect(repository.update).not.toHaveBeenCalled();
    });
});

describe('CodeReviewExecutionRepository — conditional status update reload', () => {
    it('reloads the updated row by uuid instead of stale pre-update status filter', async () => {
        const ormRepo = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            findOne: jest.fn().mockResolvedValue({
                uuid: 'log-1',
                status: AutomationStatus.IN_PROGRESS,
                message: 'step 1',
            }),
        };
        const repo = new CodeReviewExecutionRepository(ormRepo as any);

        const updated = await repo.update(
            { uuid: 'log-1', status: AutomationStatus.PENDING } as any,
            { status: AutomationStatus.IN_PROGRESS, message: 'step 1' },
        );

        expect(ormRepo.update).toHaveBeenCalledWith(
            { uuid: 'log-1', status: AutomationStatus.PENDING },
            { status: AutomationStatus.IN_PROGRESS, message: 'step 1' },
        );
        expect(ormRepo.findOne).toHaveBeenCalledWith({
            where: { uuid: 'log-1' },
        });
        expect(updated?.status).toBe(AutomationStatus.IN_PROGRESS);
    });
});

describe('AutomationExecutionService — finalizeInProgressStageLogs', () => {
    it('conditionally updates only IN_PROGRESS rows, sets message and metadata.label, and skips rows that already completed', async () => {
        const codeReviewExecutionService = {
            find: jest.fn().mockResolvedValue([
                {
                    uuid: 'log-with-label',
                    message: 'Generalist Agent — investigating...',
                    metadata: {
                        visibility: 'secondary',
                        label: 'Generalist Agent — investigating...',
                    },
                    status: AutomationStatus.IN_PROGRESS,
                },
                {
                    uuid: 'log-without-label',
                    message: 'Starting...',
                    status: AutomationStatus.IN_PROGRESS,
                },
                {
                    uuid: 'log-already-completed',
                    message: 'Generalist Agent — investigating...',
                    status: AutomationStatus.IN_PROGRESS,
                },
            ]),
            update: jest
                .fn()
                .mockResolvedValueOnce({ uuid: 'log-with-label' })
                .mockResolvedValueOnce({ uuid: 'log-without-label' })
                .mockResolvedValueOnce(null),
        };
        const service = new AutomationExecutionService(
            {} as any,
            codeReviewExecutionService as any,
            { emit: jest.fn() } as any,
        );

        const count = await service.finalizeInProgressStageLogs(
            'exec-1',
            AutomationStatus.ERROR,
            'Review failed',
        );

        expect(count).toBe(2);
        expect(codeReviewExecutionService.update).toHaveBeenCalledWith(
            { uuid: 'log-with-label', status: AutomationStatus.IN_PROGRESS },
            expect.objectContaining({
                status: AutomationStatus.ERROR,
                message: 'Review failed',
                metadata: {
                    visibility: 'secondary',
                    label: 'Generalist Agent — investigating... (Review failed)',
                },
                finishedAt: expect.any(Date),
            }),
        );
        expect(codeReviewExecutionService.update).toHaveBeenCalledWith(
            { uuid: 'log-without-label', status: AutomationStatus.IN_PROGRESS },
            expect.objectContaining({
                status: AutomationStatus.ERROR,
                message: 'Review failed',
                finishedAt: expect.any(Date),
            }),
        );
        const withoutLabelCall =
            codeReviewExecutionService.update.mock.calls[1][1];
        expect(withoutLabelCall.metadata).toBeUndefined();
    });
});
