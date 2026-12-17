import type { BusinessValidationResponse } from '../../types/review.js';

/**
 * Plain form of the processing-error copy. Servers that only return the
 * markdown explanation still match when that text is the whole result.
 */
export const BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE =
    'An error occurred while processing the system response. Please try again.';

const PROCESSING_ERROR_SUMMARY = `❌ **Error processing validation**\n\n${BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE}`;
const PARSER_FALLBACK_MISSING_INFO =
    'Error parsing validation result. Please try again.';

/**
 * Statuses that mean the check finished (passed, failed the task, or stopped
 * for a reason other than an unreadable model response).
 */
function isFinishedVerdict(status: string | undefined): boolean {
    return (
        status === 'compliant' ||
        status === 'issues_found' ||
        status === 'incomplete' ||
        status === 'task_too_thin' ||
        status === 'task_missing' ||
        status === 'task_required'
    );
}

function normalizeProcessingProse(value: string): string {
    return value
        .toLowerCase()
        .replace(/[*#_❌`]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * True when `value` is the processing-error explanation itself, not ordinary
 * result text that happens to mention those words.
 */
function isProcessingErrorText(value: string): boolean {
    const plain = normalizeProcessingProse(value);
    if (!plain) {
        return false;
    }

    const known = [
        BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE,
        PROCESSING_ERROR_SUMMARY,
        PARSER_FALLBACK_MISSING_INFO,
    ].map(normalizeProcessingProse);

    if (known.includes(plain)) {
        return true;
    }

    const shortEnough =
        plain.length <= Math.max(...known.map((item) => item.length)) + 24;

    return (
        shortEnough &&
        ((plain.startsWith('error processing validation') &&
            plain.endsWith('please try again.')) ||
            (plain.startsWith('error parsing validation result') &&
                plain.endsWith('please try again.')))
    );
}

export function businessValidationProcessingFailure(
    response: BusinessValidationResponse,
): { message: string; details: Record<string, unknown> } | undefined {
    const reason = response.verdict?.reason;
    const status = response.verdict?.status;
    const structured = response.error?.code === 'processing_error';
    const judgeFailed = reason === 'judge_failed';
    const resultText = response.result ?? '';
    const messageText = response.verdict?.message ?? '';
    const textMatch =
        isProcessingErrorText(resultText) || isProcessingErrorText(messageText);

    if (!structured && !judgeFailed && !textMatch) {
        return undefined;
    }
    // A finished verdict wins over a mention of the error phrase in its text.
    if (!structured && !judgeFailed && isFinishedVerdict(status)) {
        return undefined;
    }

    const message =
        response.error?.message?.trim() ||
        BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE;

    return {
        message,
        details: {
            code: 'processing_error',
            ...(reason ? { reason } : {}),
        },
    };
}
