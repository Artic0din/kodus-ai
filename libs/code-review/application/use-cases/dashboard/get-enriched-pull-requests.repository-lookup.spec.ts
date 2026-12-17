import { GetEnrichedPullRequestsUseCase } from './get-enriched-pull-requests.use-case';

/**
 * Fleet #470: `kodus pr reviews` looked up by origin owner/repo and missed
 * executions that `--repo-id` found after a GitHub org rename left the
 * configured full_name on the old owner.
 */

const renamedConfig = [
    {
        id: '1459373350',
        name: 'DownStream',
        organizationName: 'Artic0din',
        full_name: 'Artic0din/DownStream',
        http_url: 'https://github.com/Artic0din/DownStream',
    },
];

const buildUseCase = (
    teamRepositories: typeof renamedConfig | Array<Record<string, string>> = renamedConfig,
) => {
    const findExecutions = jest.fn(async () => ({
        data: [],
        total: 0,
        distinctPrTotal: 0,
        teamAutomationIds: ['ta-1'],
    }));

    // `any`: the test reaches private collaborators the same way the other
    // dashboard specs do.
    const useCase: any = Object.create(
        GetEnrichedPullRequestsUseCase.prototype,
    );

    Object.assign(useCase, {
        logger: {
            log: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
            debug: jest.fn(),
        },
        request: { user: { organization: { uuid: 'org-1' } } },
        authorizationService: {
            ensure: jest.fn(),
            getRepositoryScope: jest.fn().mockResolvedValue(null),
        },
        automationExecutionService: {
            findPullRequestExecutionsByOrganizationAndTeam: findExecutions,
        },
        pullRequestsService: {
            findPRNumbersByTitleAndOrganization: jest.fn(async () => []),
        },
        integrationConfigService: {
            findIntegrationConfigFormatted: jest.fn(
                async () => teamRepositories,
            ),
        },
        organizationParametersService: {
            findByKey: jest.fn(async () => null),
        },
    });

    return { useCase, findExecutions };
};

describe('GetEnrichedPullRequestsUseCase repository lookup', () => {
    const org = { organizationId: 'org-1', teamId: 't1' };

    it('resolves a renamed GitHub owner/repo to the configured repository id', async () => {
        const { useCase } = buildUseCase();

        const filters = await useCase.resolveExecutionFilters(
            {
                repositoryName: 'threadalus/DownStream',
                pullRequestNumber: 394,
            },
            org,
        );

        expect(filters).toEqual({
            allowedRepositoryIds: ['1459373350'],
            repositoryNameFilter: undefined,
            prFilters: undefined,
        });
    });

    it('resolves an origin URL (with .git) the same way as owner/repo', async () => {
        const { useCase } = buildUseCase();

        const filters = await useCase.resolveExecutionFilters(
            {
                repositoryName: 'https://github.com/threadalus/DownStream.git',
                pullRequestNumber: 394,
            },
            org,
        );

        expect(filters?.allowedRepositoryIds).toEqual(['1459373350']);
        expect(filters?.repositoryNameFilter).toBeUndefined();
    });

    it('keeps nested-namespace path segments when matching full_name', async () => {
        const { useCase } = buildUseCase([
            {
                id: 'gitlab-nested',
                name: 'repo',
                organizationName: 'group',
                full_name: 'group/subgroup/repo',
                http_url: 'https://gitlab.com/group/subgroup/repo',
            },
        ]);

        const filters = await useCase.resolveExecutionFilters(
            {
                repositoryName: 'https://gitlab.com/group/subgroup/repo.git',
                pullRequestNumber: 12,
            },
            org,
        );

        expect(filters?.allowedRepositoryIds).toEqual(['gitlab-nested']);
    });

    it('matches configured http_url when the clone URL owner is current', async () => {
        const { useCase } = buildUseCase([
            {
                id: '1459373350',
                name: 'DownStream',
                organizationName: 'Artic0din',
                full_name: 'Artic0din/DownStream',
                http_url: 'https://github.com/threadalus/DownStream',
            },
            {
                id: 'repo-other',
                name: 'DownStream',
                organizationName: 'OtherOrg',
                full_name: 'OtherOrg/DownStream',
                http_url: 'https://github.com/OtherOrg/DownStream',
            },
        ]);

        const filters = await useCase.resolveExecutionFilters(
            {
                repositoryName: 'git@github.com:threadalus/DownStream.git',
            },
            org,
        );

        // Two same short names → short-name fallback is ambiguous; only
        // http_url matching must pick the current clone URL.
        expect(filters?.allowedRepositoryIds).toEqual(['1459373350']);
    });

    it('keeps an explicit repositoryId lookup (control)', async () => {
        const { useCase } = buildUseCase();

        const filters = await useCase.resolveExecutionFilters(
            {
                repositoryId: '1459373350',
                pullRequestNumber: 394,
            },
            org,
        );

        expect(filters).toEqual({
            allowedRepositoryIds: ['1459373350'],
            repositoryNameFilter: undefined,
            prFilters: undefined,
        });
        expect(
            useCase.integrationConfigService.findIntegrationConfigFormatted,
        ).not.toHaveBeenCalled();
    });

    it('returns null when owner/repo matches no configured repo (absent control)', async () => {
        const { useCase } = buildUseCase();

        await expect(
            useCase.resolveExecutionFilters(
                {
                    repositoryName: 'other-org/MissingRepo',
                    pullRequestNumber: 394,
                },
                org,
            ),
        ).resolves.toBeNull();
    });

    it('keeps an unqualified name filter when it matches no configured repo', async () => {
        const { useCase } = buildUseCase();

        await expect(
            useCase.resolveExecutionFilters(
                { repositoryName: 'MissingRepo', pullRequestNumber: 394 },
                org,
            ),
        ).resolves.toEqual({
            allowedRepositoryIds: undefined,
            repositoryNameFilter: 'MissingRepo',
            prFilters: undefined,
        });
    });

    it('does not short-name-fallback when multiple same-named repos are configured', async () => {
        const { useCase } = buildUseCase([
            {
                id: 'repo-a',
                name: 'api',
                organizationName: 'orgA',
                full_name: 'orgA/api',
                http_url: 'https://github.com/orgA/api',
            },
            {
                id: 'repo-b',
                name: 'api',
                organizationName: 'orgB',
                full_name: 'orgB/api',
                http_url: 'https://github.com/orgB/api',
            },
        ]);

        await expect(
            useCase.resolveExecutionFilters(
                { repositoryName: 'orgC/api', pullRequestNumber: 1 },
                org,
            ),
        ).resolves.toBeNull();
    });

    it('countTotals answers zero without querying on a qualified miss', async () => {
        const { useCase, findExecutions } = buildUseCase();

        await expect(
            useCase.countTotals({
                teamId: 't1',
                repositoryName: 'other-org/MissingRepo',
            }),
        ).resolves.toEqual({ totalItems: 0, distinctPrTotal: 0 });
        expect(findExecutions).not.toHaveBeenCalled();
    });
});
