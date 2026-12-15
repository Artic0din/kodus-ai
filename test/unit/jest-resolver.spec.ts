import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

it('loads the same EE environment through the alias and the index', () => {
    const config = resolve(
        __dirname,
        '../../libs/ee/configs/environment/environment',
    );
    const expected = existsSync(`${config}.ts`)
        ? `${config}.ts`
        : `${config}.dev.ts`;

    expect(require.resolve('@libs/ee/configs/environment/environment')).toBe(
        expected,
    );
    expect(require('@libs/ee/configs/environment').environment).toBe(
        require(expected).environment,
    );
});
