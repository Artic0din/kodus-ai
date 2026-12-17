import type { BusinessValidationResponse } from '../../types/review.js';

/**
 * Plain form of the processing-error copy. Servers that only return the
 * markdown explanation still match {@link PROCESSING_ERROR_TEXT}.
 */
export const BUSINESS_VALIDATION_PROCESSING_ERROR_MESSAGE =
    'An error occurred while processing the system response. Please try again.';

const PROCESSING_ERROR_TEXT =
    /error processing validation|error occurred while processing the system response|error parsing validation result/i;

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

export function businessValidationProcessingFailure(
    response: BusinessValidationResponse,
): { message: string; details: Record<string, unknown> } | undefined {
    const reason = response.verdict?.reason;
    const status = response.verdict?.status;
    const structured = response.error?.code === 'processing_error';
    const judgeFailed = reason === 'judge_failed';
    const text = `${response.result ?? ''}\n${response.verdict?.message ?? ''}`;
    const textMatch = PROCESSING_ERROR_TEXT.test(text);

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
