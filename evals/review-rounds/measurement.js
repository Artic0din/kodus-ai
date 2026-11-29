// An empty review after a provider/context failure is not suppression evidence.
function assertCompleteRuleReview(warnings = []) {
    const failed = warnings.filter((w) =>
        ['KODY_RULES_PARTIAL', 'RULE_CONTEXT_UNAVAILABLE'].includes(w.kind),
    );
    if (failed.length) {
        throw new Error(
            `INFRA: Kody Rules were not fully evaluated: ${failed.map((w) => `${w.kind}: ${w.detail || w.reason}`).join('; ')}`,
        );
    }
}

function assertRepeatCheckMeasured(checks, fault) {
    const failed = checks.some((check) => check.model === 'failed');
    if (fault) {
        if (!fault.fired || !failed) {
            throw new Error('INFRA: not measured, the injected repeat-check fault never reached a failed check');
        }
    } else if (failed) {
        throw new Error('INFRA: the repeat check call failed');
    }
}

module.exports = { assertCompleteRuleReview, assertRepeatCheckMeasured };
