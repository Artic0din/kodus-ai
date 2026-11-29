// eslint-disable-next-line @typescript-eslint/no-require-imports
const { assertCompleteRuleReview, assertRepeatCheckMeasured } = require('./measurement');
import { buildKodyRulesPartialWarning } from '@libs/code-review/infrastructure/agents/engine/review-warnings';

describe('review-rounds measurement completeness', () => {
    it('requires the requested fault to fire before scoring a failed comparison', () => {
        expect(() => assertRepeatCheckMeasured(
            [{ model: 'failed' }], { kind: 'parse', fired: false },
        )).toThrow(/did not reach|never reached/);
        expect(() => assertRepeatCheckMeasured(
            [{ model: 'failed' }], { kind: 'parse', fired: true },
        )).not.toThrow();
        expect(() => assertRepeatCheckMeasured(
            [{ model: 'failed' }],
        )).toThrow(/repeat check call failed/);
    });

    it('rejects a production partial-shard warning before empty findings can pass suppression', () => {
        const warning = buildKodyRulesPartialWarning({
            failed: 1,
            total: 2,
            modelName: 'eval-model',
            agentName: 'kody-rules',
        });
        expect(() => assertCompleteRuleReview([warning])).toThrow(
            /INFRA.*KODY_RULES_PARTIAL/,
        );
    });

    it('rejects a rule whose declared repository context could not be retrieved', () => {
        expect(() =>
            assertCompleteRuleReview([
                {
                    kind: 'RULE_CONTEXT_UNAVAILABLE',
                    reason: 'lookup_unavailable',
                    detail: 'Missing sibling file',
                },
            ]),
        ).toThrow(/INFRA.*Missing sibling file/);
    });

    it('allows a complete review and non-provider fidelity notices', () => {
        expect(() => assertCompleteRuleReview()).not.toThrow();
        expect(() =>
            assertCompleteRuleReview([{ kind: 'BAD_FIX_DOWNGRADED' }]),
        ).not.toThrow();
    });
});
