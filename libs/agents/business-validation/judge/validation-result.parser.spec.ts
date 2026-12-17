import {
    VALIDATION_PROCESSING_ERROR,
    VALIDATION_PROCESSING_ERROR_SUMMARY,
} from './validation.types';
import { parseBusinessRulesValidationResult } from './validation-result.parser';

describe('parseBusinessRulesValidationResult processing errors', () => {
    it('marks an empty reply as a processing error', () => {
        const result = parseBusinessRulesValidationResult('   ');

        expect(result.processingError).toEqual({
            code: 'processing_error',
            message: VALIDATION_PROCESSING_ERROR.message,
        });
        expect(result.reason).toBe('parser_fallback');
        expect(result.needsMoreInfo).toBe(true);
        expect(result.status).toBeUndefined();
    });

    it('marks the processing-error prose as a failure, not a summary', () => {
        const result = parseBusinessRulesValidationResult(
            VALIDATION_PROCESSING_ERROR.message,
        );

        expect(result.reason).toBe('parser_fallback');
        expect(result.processingError?.code).toBe('processing_error');
        expect(result.status).toBeUndefined();
    });

    it('marks the markdown processing error as a failure', () => {
        const result = parseBusinessRulesValidationResult(
            VALIDATION_PROCESSING_ERROR_SUMMARY,
        );

        expect(result.reason).toBe('parser_fallback');
        expect(result.processingError?.code).toBe('processing_error');
    });

    it('marks broken JSON as a processing error', () => {
        const result = parseBusinessRulesValidationResult('{ "summary": ');

        expect(result.processingError?.code).toBe('processing_error');
        expect(result.reason).toBe('parser_fallback');
        expect(result.summary).toBe(VALIDATION_PROCESSING_ERROR_SUMMARY);
    });

    it('marks an object whose only content is the processing error', () => {
        const result = parseBusinessRulesValidationResult({
            summary: VALIDATION_PROCESSING_ERROR_SUMMARY,
        });

        expect(result.reason).toBe('parser_fallback');
        expect(result.processingError).toEqual({
            code: 'processing_error',
            message: VALIDATION_PROCESSING_ERROR.message,
        });
    });

    it('keeps a compliant verdict', () => {
        const result = parseBusinessRulesValidationResult({
            needsMoreInfo: false,
            summary: 'All requirements are met.',
            requirements: [
                {
                    requirement: 'Persists per user',
                    state: 'met',
                    confidence: 'high',
                },
            ],
        });

        expect(result.status).toBe('compliant');
        expect(result.processingError).toBeUndefined();
    });

    it('keeps a noncompliant verdict', () => {
        const result = parseBusinessRulesValidationResult({
            needsMoreInfo: false,
            summary: 'A requirement is missing.',
            requirements: [
                {
                    requirement: 'Defaults to comfortable',
                    state: 'missing',
                    confidence: 'high',
                },
            ],
        });

        expect(result.status).toBe('issues_found');
        expect(result.processingError).toBeUndefined();
    });

    it('keeps ordinary prose that is not a processing error', () => {
        const result = parseBusinessRulesValidationResult(
            'The discount applies to annual plans only.',
        );

        expect(result.processingError).toBeUndefined();
        expect(result.summary).toBe(
            'The discount applies to annual plans only.',
        );
        expect(result.reason).toBeUndefined();
    });

    it('keeps a longer answer that only mentions the processing-error phrase', () => {
        const prose =
            'Defaults to comfortable is missing. Note: do not show "Error processing validation" to users.';
        const result = parseBusinessRulesValidationResult(prose);

        expect(result.processingError).toBeUndefined();
        expect(result.summary).toBe(prose);
        expect(result.reason).toBeUndefined();
    });

    it('marks processing-error prose with empty requirements as a failure', () => {
        const result = parseBusinessRulesValidationResult({
            needsMoreInfo: false,
            summary: VALIDATION_PROCESSING_ERROR_SUMMARY,
            requirements: [],
            findings: [],
        });

        expect(result.reason).toBe('parser_fallback');
        expect(result.processingError?.code).toBe('processing_error');
        expect(result.status).toBeUndefined();
    });

    it('marks variant processing-error prose as a failure', () => {
        for (const prose of [
            'Error processing validation: timeout. Please try again.',
            'Error parsing validation result: timeout. Please try again.',
        ]) {
            const result = parseBusinessRulesValidationResult(prose);

            expect(result.reason).toBe('parser_fallback');
            expect(result.processingError?.code).toBe('processing_error');
        }
    });
});
