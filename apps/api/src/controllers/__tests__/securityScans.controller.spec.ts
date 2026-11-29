import { ForbiddenException, NotFoundException } from '@nestjs/common';

import {
    Action,
    ResourceType,
} from '@libs/identity/domain/permissions/enums/permissions.enum';
import { GetSecurityScansUseCase } from '@libs/security-scan/application/get-security-scans.use-case';
import { SecurityScanSchedulesUseCase } from '@libs/security-scan/application/security-scan-schedules.use-case';

import { SecurityScansController } from '../securityScans.controller';

describe('SecurityScansController.listSchedules', () => {
    const granted = { id: '123', platform: 'GITLAB', host: 'gitlab.a.io' };
    const otherHost = { ...granted, host: 'gitlab.b.io' };
    const otherPlatform = { ...granted, platform: 'GITHUB' };
    const rows = [granted, otherHost, otherPlatform].map((repository) => ({
        repository,
    }));

    it.each([
        { ids: ['123'], configured: [granted], expected: [rows[0]] },
        { ids: ['123'], configured: [granted, otherHost], expected: [] },
        { ids: ['123'], configured: [granted, otherPlatform], expected: [] },
        { ids: [], configured: [granted], expected: [] },
        { ids: null, configured: [granted, otherHost], expected: rows },
    ])(
        'lists schedules within the resolved permission scope (%#)',
        async ({ ids, configured, expected }) => {
            const configs = {
                findByOrganizationAndConfigKey: jest.fn(async () =>
                    configured.map(({ id, platform, host }) => ({
                        integration: { platform },
                        configValue: [
                            { id, http_url: `https://${host}/org/repo` },
                        ],
                    })),
                ),
            };
            const scans = new GetSecurityScansUseCase(
                ...([{}, configs] as unknown as ConstructorParameters<
                    typeof GetSecurityScansUseCase
                >),
            );
            const schedules = new SecurityScanSchedulesUseCase(
                ...([
                    { list: jest.fn(async () => rows) },
                    {},
                    {},
                ] as unknown as ConstructorParameters<
                    typeof SecurityScanSchedulesUseCase
                >),
            );
            const controller = new SecurityScansController(
                ...([
                    { user: { organization: { uuid: 'org-1' } } },
                    {},
                    scans,
                    {},
                    { getRepositoryScope: jest.fn(async () => ids) },
                    { isEnabledFor: jest.fn(async () => true) },
                    schedules,
                ] as unknown as ConstructorParameters<
                    typeof SecurityScansController
                >),
            );

            await expect(controller.listSchedules()).resolves.toEqual(
                expected,
            );
        },
    );
});

describe('SecurityScansController.start', () => {
    const setup = (allowed: string[]) => {
        const startSecurityScan = {
            execute: jest.fn(async () => ({ uuid: 'scan-1' })),
        };
        const authorizationService = {
            ensure: jest.fn(async ({ repoIds }: { repoIds: string[] }) => {
                if (!repoIds.every((id) => allowed.includes(id))) {
                    throw new ForbiddenException();
                }
            }),
        };
        const controller = new SecurityScansController(
            { user: { uuid: 'u-1', organization: { uuid: 'org-1' } } } as any,
            startSecurityScan as any,
            {} as any,
            {} as any,
            authorizationService as any,
            { isEnabledFor: jest.fn(async () => true) } as any,
            {} as any,
        );
        return { controller, startSecurityScan, authorizationService };
    };

    it('authorizes the repository the scan runs on, and starts nothing for one the caller may not scan', async () => {
        const { controller, startSecurityScan, authorizationService } = setup([
            'repo-allowed',
        ]);

        await expect(
            controller.start({
                teamId: 't-1',
                repositoryId: 'repo-other',
                maxUsd: 5,
            } as any),
        ).rejects.toThrow(ForbiddenException);

        expect(authorizationService.ensure).toHaveBeenCalledWith(
            expect.objectContaining({ repoIds: ['repo-other'] }),
        );
        expect(startSecurityScan.execute).not.toHaveBeenCalled();
    });

    it('starts the scan of a repository the caller may scan, once authorized on it', async () => {
        const { controller, startSecurityScan, authorizationService } = setup([
            'repo-allowed',
        ]);

        await controller.start({
            teamId: 't-1',
            repositoryId: 'repo-allowed',
            maxUsd: 5,
        } as any);

        expect(authorizationService.ensure).toHaveBeenCalledWith(
            expect.objectContaining({ repoIds: ['repo-allowed'] }),
        );

        expect(startSecurityScan.execute).toHaveBeenCalledWith(
            expect.objectContaining({ repositoryId: 'repo-allowed' }),
        );
    });
});

describe('SecurityScansController.cancel', () => {
    const scan = {
        uuid: '507f1f77bcf86cd799439011',
        repository: { id: 'repo-allowed' },
    };

    const setup = (allowed: string[] | null) => {
        const getSecurityScans = {
            get: jest.fn(
                async (
                    _org: string,
                    _id: string,
                    ids: string[] | undefined,
                ) => {
                    if (ids && !ids.includes(scan.repository.id)) {
                        throw new NotFoundException('Security scan not found.');
                    }
                    return scan;
                },
            ),
        };
        const cancelSecurityScan = {
            execute: jest.fn(async () => ({ ...scan, status: 'cancelled' })),
        };
        const authorizationService = {
            getRepositoryScope: jest.fn(async () => allowed),
        };
        const controller = new SecurityScansController(
            { user: { uuid: 'u-1', organization: { uuid: 'org-1' } } } as any,
            {} as any,
            getSecurityScans as any,
            cancelSecurityScan as any,
            authorizationService as any,
            { isEnabledFor: jest.fn(async () => true) } as any,
            {} as any,
        );
        return {
            controller,
            getSecurityScans,
            cancelSecurityScan,
            authorizationService,
        };
    };

    it('cancels a scan of a repository the caller may scan', async () => {
        const {
            controller,
            getSecurityScans,
            cancelSecurityScan,
            authorizationService,
        } = setup(['repo-allowed']);

        await controller.cancel(scan.uuid);

        expect(authorizationService.getRepositoryScope).toHaveBeenCalledWith(
            expect.objectContaining({
                action: Action.Create,
                resource: ResourceType.SecurityScan,
            }),
        );
        expect(getSecurityScans.get).toHaveBeenCalledWith('org-1', scan.uuid, [
            'repo-allowed',
        ]);
        expect(cancelSecurityScan.execute).toHaveBeenCalledWith({
            organizationId: 'org-1',
            scanId: scan.uuid,
        });
    });

    it('loads the scan organization-wide for an organization-wide grant', async () => {
        const { controller, getSecurityScans, cancelSecurityScan } =
            setup(null);

        await controller.cancel(scan.uuid);

        expect(getSecurityScans.get).toHaveBeenCalledWith(
            'org-1',
            scan.uuid,
            undefined,
        );
        expect(cancelSecurityScan.execute).toHaveBeenCalled();
    });

    it('answers not found, cancelling nothing, when the caller may not scan that repository', async () => {
        const { controller, cancelSecurityScan } = setup(['repo-other']);

        await expect(controller.cancel(scan.uuid)).rejects.toThrow(
            NotFoundException,
        );
        expect(cancelSecurityScan.execute).not.toHaveBeenCalled();
    });
});
