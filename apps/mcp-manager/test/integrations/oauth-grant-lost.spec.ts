import axios from 'axios';
import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';

import { IntegrationOAuthService } from '../../src/modules/integrations/integration-oauth.service';
import { MCPIntegrationOAuthEntity } from '../../src/modules/integrations/entities/mcp-integration-oauth.entity';
import { MCPIntegrationOAuthStatus } from '../../src/modules/integrations/enums/integration.enum';
import { EncryptionUtils } from '../../src/common/utils/encryption';

jest.mock('axios');

// Production 2026-10-29: ~1.4k reviews a day failed to register Linear (and
// Sentry, Notion, ClickUp) with `invalid_token`. When a token can no longer be
// refreshed, the manager kept handing out the expired one with the grant still
// ACTIVE, so every review retried it and the UI never asked to reconnect.
class FakeRepo {
    rows: any[] = [];
    private nextId = 1;
    // The refresh lock is a Postgres advisory lock; one process needs none.
    manager = {
        transaction: async (work: (m: any) => Promise<unknown>) =>
            work({
                query: async () => [{ locked: true }],
                getRepository: () => this,
            }),
    };
    async findOne({ where }: { where: any }) {
        return (
            this.rows.find(
                (r) =>
                    r.integrationId === where.integrationId &&
                    r.organizationId === where.organizationId,
            ) ?? null
        );
    }
    create(obj: any) {
        return { id: `row-${this.nextId++}`, ...obj };
    }
    // Like UPDATE … WHERE: every criterion must still hold.
    async update(criteria: any, partial: any) {
        const row = this.rows.find((r) =>
            Object.entries(criteria).every(([k, v]) => r[k] === v),
        );
        if (!row) return { affected: 0 };
        Object.assign(row, partial);
        return { affected: 1 };
    }
    async save(entity: any) {
        const idx = this.rows.findIndex(
            (r) =>
                r.integrationId === entity.integrationId &&
                r.organizationId === entity.organizationId,
        );
        if (idx >= 0) this.rows[idx] = entity;
        else this.rows.push(entity);
        return entity;
    }
}

describe('IntegrationOAuthService — a grant that can no longer be refreshed', () => {
    const ORG = 'org-1';
    const INT = 'linear-default';
    let service: IntegrationOAuthService;
    let repository: FakeRepo;

    beforeEach(async () => {
        (axios.post as jest.Mock).mockReset();
        repository = new FakeRepo();
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                IntegrationOAuthService,
                EncryptionUtils,
                {
                    provide: ConfigService,
                    useValue: {
                        get: (key: string) =>
                            key === 'encryption.secret'
                                ? 'test-encryption-secret'
                                : undefined,
                    },
                },
                {
                    provide: getRepositoryToken(MCPIntegrationOAuthEntity),
                    useValue: repository,
                },
            ],
        }).compile();
        service = module.get(IntegrationOAuthService);
    });

    const storeExpired = (tokens: Record<string, unknown>) =>
        service.saveOAuthState(ORG, INT, MCPIntegrationOAuthStatus.ACTIVE, {
            clientId: 'client-1',
            redirectUri: 'https://app.kodus.io/callback',
            asMetadata: { token_endpoint: 'https://idp/token' },
            tokens: {
                accessToken: 'expired-access',
                expiresIn: 3600,
                expiresAt: Date.now() - 60_000,
                ...tokens,
            },
        } as any);

    it('stops sending the token and marks the grant inactive when the provider rejects the refresh', async () => {
        await storeExpired({ refreshToken: 'revoked-refresh' });
        (axios.post as jest.Mock).mockResolvedValue({
            status: 400,
            data: { error: 'invalid_grant' },
        });

        expect(await service.resolveManagedAuthHeaders(ORG, INT)).toEqual({});
        expect(await service.getOAuthStatus(ORG, INT)).toBe(
            MCPIntegrationOAuthStatus.INACTIVE,
        );

        expect(await service.resolveManagedAuthHeaders(ORG, INT)).toEqual({});
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    it('drops the stored tokens, so no other read path hands them out', async () => {
        await storeExpired({ refreshToken: 'revoked-refresh' });
        (axios.post as jest.Mock).mockResolvedValue({
            status: 400,
            data: { error: 'invalid_grant' },
        });

        await service.resolveManagedAuthHeaders(ORG, INT);

        expect((await service.getOAuthState(ORG, INT))?.tokens).toBeUndefined();
    });

    it.each([
        ['400 invalid_request', 400, 'invalid_request'],
        ['401 invalid_client', 401, 'invalid_client'],
    ])(
        'keeps the grant on a %s, which does not say the grant is gone',
        async (_label, status, error) => {
            await storeExpired({ refreshToken: 'good-refresh' });
            (axios.post as jest.Mock).mockResolvedValue({
                status,
                data: { error },
            });

            await service.resolveManagedAuthHeaders(ORG, INT);

            expect(await service.getOAuthStatus(ORG, INT)).toBe(
                MCPIntegrationOAuthStatus.ACTIVE,
            );
        },
    );

    it.each([
        ['the same inputs', 'original-client-secret', 1],
        ['a changed client secret', 'new-client-secret', 2],
    ])(
        'shares only matching in-flight refreshes: %s',
        async (_label, clientSecret, calls) => {
            await storeExpired({ refreshToken: 'r1' });
            const stored = await service.getOAuthState(ORG, INT);
            jest.mocked(axios.post).mockResolvedValue({
                status: 503,
                data: {},
            });

            const organizationId = ORG;
            const integrationId = INT;
            const original = {
                ...stored,
                clientSecret: 'original-client-secret',
            };
            const second = { ...stored, clientSecret };

            await Promise.all([
                service.refreshOAuthStateIfNeeded({
                    organizationId,
                    integrationId,
                    oauthState: original,
                }),
                service.refreshOAuthStateIfNeeded({
                    organizationId,
                    integrationId,
                    oauthState: second,
                }),
            ]);
            expect(axios.post).toHaveBeenCalledTimes(calls);

            await service.refreshOAuthStateIfNeeded({
                organizationId,
                integrationId,
                oauthState: original,
            });
            expect(axios.post).toHaveBeenCalledTimes(calls + 1);
        },
    );

    it('keeps the grant another request rotated while this one was refused', async () => {
        await storeExpired({ refreshToken: 'r1' });
        (axios.post as jest.Mock).mockImplementation(async () => {
            // A concurrent request spent r1 first and saved the rotated grant.
            await service.saveOAuthState(
                ORG,
                INT,
                MCPIntegrationOAuthStatus.ACTIVE,
                {
                    clientId: 'client-1',
                    redirectUri: 'https://app.kodus.io/callback',
                    asMetadata: { token_endpoint: 'https://idp/token' },
                    tokens: {
                        accessToken: 'fresh-access',
                        refreshToken: 'r2',
                        expiresIn: 3600,
                        expiresAt: Date.now() + 3_600_000,
                    },
                } as any,
            );
            // The refresh call sets `validateStatus: () => true`, so axios
            // resolves a 400 here as it does in production.
            return { status: 400, data: { error: 'invalid_grant' } };
        });

        expect(await service.resolveManagedAuthHeaders(ORG, INT)).toEqual({
            Authorization: 'Bearer fresh-access',
        });
        const [url, body] = (axios.post as jest.Mock).mock.calls[0];
        expect(url).toBe('https://idp/token');
        expect(new URLSearchParams(body).get('refresh_token')).toBe('r1');
        expect(await service.getOAuthStatus(ORG, INT)).toBe(
            MCPIntegrationOAuthStatus.ACTIVE,
        );
    });

    it.each(['before the lock', 'during the refresh'])(
        'returns the complete winning grant when a reconnect wins %s',
        async (timing) => {
            await storeExpired({ refreshToken: 'fixture-refresh' });
            const before = await service.getOAuthState(ORG, INT);
            if (!before) throw new Error('Expected a stored grant');
            const reconnect = () =>
                service.saveOAuthState(
                    ORG,
                    INT,
                    MCPIntegrationOAuthStatus.ACTIVE,
                    {
                        ...before,
                        clientId: 'replacement-client',
                        tokens: {
                            accessToken: 'replacement-access',
                            refreshToken: 'replacement-refresh',
                        },
                    },
                );
            if (timing === 'before the lock') {
                await reconnect();
            } else {
                jest.mocked(axios.post).mockImplementationOnce(async () => {
                    await reconnect();
                    return {
                        status: 200,
                        data: {
                            access_token: 'spent-access',
                            expires_in: 3600,
                        },
                    };
                });
            }

            const refreshed = await service.refreshOAuthStateIfNeeded({
                organizationId: ORG,
                integrationId: INT,
                oauthState: before,
            });
            expect(refreshed).toEqual(await service.getOAuthState(ORG, INT));
            expect(refreshed.clientId).toBe('replacement-client');
            expect(refreshed.tokens?.accessToken).toBe('replacement-access');
        },
    );

    it('marks the grant inactive when an expiring token has no refresh token', async () => {
        await storeExpired({ refreshToken: undefined });

        expect(await service.resolveManagedAuthHeaders(ORG, INT)).toEqual({});
        expect(await service.getOAuthStatus(ORG, INT)).toBe(
            MCPIntegrationOAuthStatus.INACTIVE,
        );
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('keeps the grant when the token endpoint fails for a reason that can pass', async () => {
        await storeExpired({ refreshToken: 'good-refresh' });
        (axios.post as jest.Mock).mockResolvedValue({
            status: 503,
            data: 'Service Unavailable',
        });

        expect(await service.resolveManagedAuthHeaders(ORG, INT)).toEqual({
            Authorization: 'Bearer expired-access',
        });
        expect(await service.getOAuthStatus(ORG, INT)).toBe(
            MCPIntegrationOAuthStatus.ACTIVE,
        );
    });

    it('logs HTTP status without exposing provider request or response data', async () => {
        await storeExpired({ refreshToken: 'fixture-refresh' });
        jest.mocked(axios.post).mockRejectedValue({
            config: { data: 'synthetic request payload' },
            response: { status: 503, data: 'synthetic response payload' },
        });
        const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        try {
            await expect(
                service.resolveManagedAuthHeaders(ORG, INT),
            ).resolves.toEqual({
                Authorization: 'Bearer expired-access',
            });
            expect(log.mock.calls).toEqual([
                [
                    'Error checking/refreshing OAuth token:',
                    {
                        organizationId: ORG,
                        integrationId: INT,
                        status: 503,
                    },
                ],
            ]);
        } finally {
            log.mockRestore();
        }
    });

    it('keeps connection capacity available while separate grants refresh', async () => {
        await storeExpired({ refreshToken: 'fixture-refresh' });
        const state = await service.getOAuthState(ORG, INT);
        if (!state) throw new Error('Expected a stored grant');
        const integrationIds = Array.from(
            { length: 8 },
            (_, index) => `grant-${index}`,
        );
        await Promise.all(
            integrationIds.map((id) =>
                service.saveOAuthState(
                    ORG,
                    id,
                    MCPIntegrationOAuthStatus.ACTIVE,
                    state,
                ),
            ),
        );
        let release: () => void = () => undefined;
        const provider = new Promise<void>((resolve) => {
            release = resolve;
        });
        jest.mocked(axios.post).mockImplementation(async () => {
            await provider;
            return {
                status: 200,
                data: { access_token: 'renewed-access', expires_in: 3600 },
            };
        });
        const transaction = jest.spyOn(repository.manager, 'transaction');
        const requests = integrationIds.map((integrationId) =>
            service.resolveManagedAuthHeaders(ORG, integrationId),
        );
        try {
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(transaction).toHaveBeenCalledTimes(4);
        } finally {
            release();
            await Promise.all(requests);
        }
        expect(transaction).toHaveBeenCalledTimes(8);
    });

    it('shares a failed refresh attempt and allows the next request to retry', async () => {
        await storeExpired({ refreshToken: 'fixture-refresh' });
        jest.mocked(axios.post).mockResolvedValue({
            status: 503,
            data: 'unavailable',
        });
        const transaction = jest.spyOn(repository.manager, 'transaction');
        const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        try {
            await expect(
                Promise.all([
                    service.resolveManagedAuthHeaders(ORG, INT),
                    service.resolveManagedAuthHeaders(ORG, INT),
                    service.resolveManagedAuthHeaders(ORG, INT),
                ]),
            ).resolves.toEqual(
                Array(3).fill({ Authorization: 'Bearer expired-access' }),
            );
            expect(transaction).toHaveBeenCalledTimes(1);
            expect(axios.post).toHaveBeenCalledTimes(1);

            jest.mocked(axios.post).mockResolvedValue({
                status: 200,
                data: { access_token: 'renewed-access', expires_in: 3600 },
            });
            await expect(
                service.resolveManagedAuthHeaders(ORG, INT),
            ).resolves.toEqual({
                Authorization: 'Bearer renewed-access',
            });
            expect(transaction).toHaveBeenCalledTimes(2);
            expect(axios.post).toHaveBeenCalledTimes(2);
        } finally {
            log.mockRestore();
        }
    });

    it('keeps a token whose provider never said when it expires', async () => {
        await storeExpired({ expiresIn: undefined, refreshToken: undefined });

        expect(await service.resolveManagedAuthHeaders(ORG, INT)).toEqual({
            Authorization: 'Bearer expired-access',
        });
        expect(await service.getOAuthStatus(ORG, INT)).toBe(
            MCPIntegrationOAuthStatus.ACTIVE,
        );
    });
});
