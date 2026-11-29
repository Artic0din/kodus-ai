import { createConnection, type Connection } from 'mongoose';
import { SelfHostedDoctorService } from '../../../apps/api/src/doctor/self-hosted-doctor.service';
import type { DoctorTeam } from '../../../apps/api/src/doctor/doctor.types';
import { resolveMongoTestGate } from '../mongo-test-uri';

const { shouldSkip, mongoUri } = resolveMongoTestGate('kodus_test');
(shouldSkip ? describe.skip : describe)(
    'doctor comment delivery evidence',
    () => {
        const organizationId = `doctor-delivery-${process.pid}-${Date.now()}`;
        const current = new Date();
        const old = new Date(current.getTime() - 30 * 86_400_000).toISOString();
        const team: DoctorTeam = {
            organizationId,
            organizationName: 'Test org',
            organizationActive: true,
            teamId: 'team',
            teamName: 'Team',
            teamStatus: 'active',
            integrationActive: true,
            platform: 'GITHUB',
            repositories: [],
            codeReviewAutomationActive: true,
        };
        let mongo: Connection;
        let doctor: SelfHostedDoctorService;

        beforeAll(async () => {
            mongo = await createConnection(mongoUri).asPromise();
            doctor = Object.assign(
                Object.create(SelfHostedDoctorService.prototype),
                { mongo },
            );
            const doc = (id: string) => ({
                organizationId,
                repository: { id },
                updatedAt: current,
            });
            await mongo.collection('pullRequests').insertMany([
                {
                    ...doc('old'),
                    files: [
                        {
                            suggestions: [
                                { deliveryStatus: 'sent', createdAt: old },
                                {
                                    deliveryStatus: 'not_sent',
                                    createdAt: current.toISOString(),
                                },
                            ],
                        },
                    ],
                    prLevelSuggestions: [
                        { deliveryStatus: 'sent', createdAt: old },
                    ],
                },
                {
                    ...doc('inline'),
                    files: [
                        {
                            suggestions: [
                                {
                                    deliveryStatus: 'sent',
                                    createdAt: current.toISOString(),
                                },
                            ],
                        },
                    ],
                },
                {
                    ...doc('summary'),
                    prLevelSuggestions: [
                        { deliveryStatus: 'sent', createdAt: current },
                    ],
                },
            ]);
        });

        afterAll(async () => {
            if (!mongo) return;
            await mongo
                .collection('pullRequests')
                .deleteMany({ organizationId });
            await mongo.close();
        });

        it('uses a recent sent suggestion in either delivery format as evidence', async () => {
            await expect(doctor['postedComments'](team, 'old')).resolves.toBe(
                0,
            );
            await expect(
                doctor['postedComments'](team, 'inline'),
            ).resolves.toBe(1);
            await expect(
                doctor['postedComments'](team, 'summary'),
            ).resolves.toBe(1);
        });
    },
);
