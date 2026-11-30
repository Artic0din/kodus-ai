import type { QueryRunner } from 'typeorm';
import { WorkflowJobsRetentionIndexes2026111710000000 } from './migrations/2026111710000000-WorkflowJobsRetentionIndexes';

describe('workflow job retention index rollback', () => {
    it('discards an invalid original index before rebuilding it and dropping the replacement', async () => {
        const query = jest.fn(async (sql: string) =>
            sql.includes('AND NOT i.indisvalid') ? [{}] : [],
        );
        await new WorkflowJobsRetentionIndexes2026111710000000().down({
            query,
        } as unknown as QueryRunner);
        const statements = query.mock.calls.map(([sql]) => sql);
        const position = (operation: string, index: string) =>
            statements.findIndex(
                (sql) => sql.includes(operation) && sql.includes(index),
            );
        const invalid = position('DROP INDEX', 'idx_workflow_jobs_webhook_monitor');
        const restored = position('CREATE INDEX', 'idx_workflow_jobs_webhook_monitor');
        const replacement = position('DROP INDEX', 'idx_workflow_jobs_updated_at');
        expect(invalid).toBeGreaterThan(-1);
        expect(restored).toBeGreaterThan(invalid);
        expect(replacement).toBeGreaterThan(restored);
    });
});
