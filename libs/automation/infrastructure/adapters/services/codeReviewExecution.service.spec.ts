import { AutomationStatus } from '@libs/automation/domain/automation/enum/automation-status';
import { CodeReviewExecutionService } from './codeReviewExecution.service';
import { AutomationExecutionService } from './automationExecution.service';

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
});

describe('AutomationExecutionService — finalizeInProgressStageLogs', () => {
    it('preserves each stage log existing non-empty message and falls back when blank', async () => {
        const codeReviewExecutionService = {
            find: jest.fn().mockResolvedValue([
                {
                    uuid: 'log-with-msg',
                    message: 'Generalist Agent — batch 1/2 — step 4',
                    status: AutomationStatus.IN_PROGRESS,
                },
                {
                    uuid: 'log-blank',
                    message: '   ',
                    status: AutomationStatus.IN_PROGRESS,
                },
            ]),
            updateById: jest.fn().mockResolvedValue({}),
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
        expect(codeReviewExecutionService.updateById).toHaveBeenCalledWith(
            'log-with-msg',
            expect.objectContaining({
                status: AutomationStatus.ERROR,
                message: 'Generalist Agent — batch 1/2 — step 4',
                finishedAt: expect.any(Date),
            }),
        );
        expect(codeReviewExecutionService.updateById).toHaveBeenCalledWith(
            'log-blank',
            expect.objectContaining({
                status: AutomationStatus.ERROR,
                message: 'Review failed',
                finishedAt: expect.any(Date),
            }),
        );
    });
});
