import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import {
    MAX_REVIEW_DIRECTIVE_LENGTH,
    normalizeReviewDirective,
} from '@libs/common/utils/codeManagement/codeCommentMarkers';
import {
    CliReviewRequestDto,
    TrialCliReviewRequestDto,
} from '../cli-review.dto';
import { createApiValidationPipe } from '../../utils/api-validation-pipe';

const VALIDATION_OPTIONS = { whitelist: true, forbidNonWhitelisted: true };
const MAX_FOCUS_INPUT_LENGTH = MAX_REVIEW_DIRECTIVE_LENGTH * 4;
const apiPipe = createApiValidationPipe();

const validateDto = <T extends object>(
    dto: new () => T,
    plain: Record<string, unknown>,
) => validate(plainToInstance(dto, plain), VALIDATION_OPTIONS);

describe('CliReviewRequestDto config.focus validation', () => {
    const basePayload = {
        diff: 'diff --git a/src/auth.ts b/src/auth.ts\n+export const ok = true;',
    };

    it('accepts config.focus on CliReviewRequestDto under whitelist + forbidNonWhitelisted', async () => {
        const payload = {
            ...basePayload,
            config: { focus: 'the auth and session logic' },
        };

        await expect(
            validateDto(CliReviewRequestDto, payload),
        ).resolves.toEqual([]);

        const transformed = await apiPipe.transform(payload, {
            type: 'body',
            metatype: CliReviewRequestDto,
        });
        expect(transformed.config?.focus).toBe('the auth and session logic');
    });

    it('accepts config.focus on TrialCliReviewRequestDto through the API pipe', async () => {
        const payload = {
            ...basePayload,
            fingerprint: 'device_fingerprint_123',
            config: { focus: 'token validation' },
        };

        await expect(
            validateDto(TrialCliReviewRequestDto, payload),
        ).resolves.toEqual([]);

        const transformed = await apiPipe.transform(payload, {
            type: 'body',
            metatype: TrialCliReviewRequestDto,
        });
        expect(transformed.config?.focus).toBe('token validation');
    });

    it('allows omitting config.focus and lets directives above the 500-char prompt cap truncate downstream', async () => {
        await expect(
            validateDto(CliReviewRequestDto, { ...basePayload, config: {} }),
        ).resolves.toEqual([]);

        const padded = {
            ...basePayload,
            config: { focus: `${' '.repeat(510)}auth` },
        };
        const transformedPadded = await apiPipe.transform(padded, {
            type: 'body',
            metatype: CliReviewRequestDto,
        });
        expect(normalizeReviewDirective(transformedPadded.config?.focus)).toBe(
            'auth',
        );

        const truncatable = {
            ...basePayload,
            config: { focus: 'x'.repeat(MAX_REVIEW_DIRECTIVE_LENGTH + 100) },
        };
        const transformedLong = await apiPipe.transform(truncatable, {
            type: 'body',
            metatype: CliReviewRequestDto,
        });
        expect(
            normalizeReviewDirective(transformedLong.config?.focus)?.length,
        ).toBe(MAX_REVIEW_DIRECTIVE_LENGTH);

        await expect(
            validateDto(CliReviewRequestDto, {
                ...basePayload,
                config: { focus: 'x'.repeat(MAX_FOCUS_INPUT_LENGTH) },
            }),
        ).resolves.toEqual([]);
    });

    it(`rejects config.focus longer than ${MAX_FOCUS_INPUT_LENGTH} characters`, async () => {
        const oversized = {
            ...basePayload,
            config: { focus: 'x'.repeat(MAX_FOCUS_INPUT_LENGTH + 1) },
        };

        const errors = await validateDto(CliReviewRequestDto, oversized);
        expect(errors).toHaveLength(1);
        expect(errors[0].property).toBe('config');
        expect(errors[0].children?.[0].property).toBe('focus');
        expect(errors[0].children?.[0].constraints?.maxLength).toBeDefined();

        await expect(
            apiPipe.transform(oversized, {
                type: 'body',
                metatype: CliReviewRequestDto,
            }),
        ).rejects.toThrow(BadRequestException);
    });

    it.each([
        123,
        true,
        ['auth'],
        { area: 'auth' },
        { toString: null },
        Object.create(null),
    ])(
        'rejects non-string config.focus value %p under both validate and the production ValidationPipe',
        async (invalidFocus) => {
            const payload = {
                ...basePayload,
                config: { focus: invalidFocus },
            };

            const errors = await validateDto(CliReviewRequestDto, payload);
            expect(errors).toHaveLength(1);
            expect(errors[0].property).toBe('config');
            expect(errors[0].children?.[0].property).toBe('focus');
            expect(errors[0].children?.[0].constraints?.isString).toBeDefined();

            await expect(
                apiPipe.transform(payload, {
                    type: 'body',
                    metatype: CliReviewRequestDto,
                }),
            ).rejects.toThrow(BadRequestException);
        },
    );

    it('still rejects unknown config properties', async () => {
        const unknownPayload = {
            ...basePayload,
            config: { unknownOption: true },
        };

        const errors = await validateDto(CliReviewRequestDto, unknownPayload);
        expect(errors).toHaveLength(1);
        expect(errors[0].children?.[0].property).toBe('unknownOption');
        expect(
            errors[0].children?.[0].constraints?.whitelistValidation,
        ).toBeDefined();

        await expect(
            apiPipe.transform(unknownPayload, {
                type: 'body',
                metatype: CliReviewRequestDto,
            }),
        ).rejects.toThrow(BadRequestException);
    });
});
