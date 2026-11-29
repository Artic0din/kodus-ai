import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { riskCriteriaSchema } from '@libs/core/infrastructure/config/types/general/risk-assessment';
import { PreviewPrApprovalDto, PreviewPrRiskDto } from './risk-assessment.dto';

it('keeps unsaved team guidance intact through the real API transformation', async () => {
    const input = {
        teamId: 'team',
        repositoryId: 'repo',
        prNumber: 42,
        criteria: [
            {
                id: 'access',
                name: 'Access',
                enabled: true,
                instructions: 'Check account isolation.',
                includedFiles: ['src/**/*.{ts,tsx}'],
            },
        ],
    };
    const result = await new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        transformOptions: { enableImplicitConversion: true },
    }).transform(input, { type: 'body', metatype: PreviewPrRiskDto });
    expect(JSON.parse(JSON.stringify(result))).toEqual(input);
    expect(riskCriteriaSchema.safeParse(result.criteria).success).toBe(true);
});

it.each(['assumeClean', 'assumeEnabled'])(
    'validates %s before implicit boolean conversion',
    async (key) => {
        const pipe = new ValidationPipe({
            transform: true,
            transformOptions: { enableImplicitConversion: true },
        });
        const input = { teamId: 'team', repositoryId: 'repo', prNumber: 42 };
        const metadata = {
            type: 'body' as const,
            metatype: PreviewPrApprovalDto,
        };

        await expect(
            pipe.transform({ ...input, [key]: 'false' }, metadata),
        ).rejects.toThrow();
        await expect(
            pipe.transform({ ...input, [key]: false }, metadata),
        ).resolves.toMatchObject({ [key]: false });
    },
);
