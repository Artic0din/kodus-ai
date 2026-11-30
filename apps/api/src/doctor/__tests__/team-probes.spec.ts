import type { DoctorContext, DoctorTeam } from '../doctor.types';
import { SelfHostedDoctorService } from '../self-hosted-doctor.service';

const team = (id: string): DoctorTeam => ({
    organizationId: 'org',
    organizationName: 'Test org',
    organizationActive: true,
    teamId: id,
    teamName: id,
    teamStatus: 'active',
    integrationActive: true,
    platform: 'GITHUB',
    repositories: [{ id, name: id }],
    codeReviewAutomationActive: true,
});

it('keeps the other teams in the report when a clone lookup rejects', async () => {
    const getCloneParams = jest
        .fn()
        .mockRejectedValueOnce(new Error('fixture lookup failed'))
        .mockResolvedValueOnce(null);
    const doctor: SelfHostedDoctorService = Object.assign(
        Object.create(SelfHostedDoctorService.prototype),
        { codeManagementService: { getCloneParams } },
    );
    const teams = [team('first'), team('second')];
    const context: DoctorContext = {
        teams,
        env: {},
        licensed: false,
        codeReviewAutomationSeeded: true,
    };

    await expect(doctor['testClones'](context)).resolves.toEqual([
        { team: teams[0], repository: 'first', error: expect.any(String) },
        { team: teams[1], repository: 'second', error: expect.any(String) },
    ]);
    expect(getCloneParams).toHaveBeenCalledTimes(2);
});
