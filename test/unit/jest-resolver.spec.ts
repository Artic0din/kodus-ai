import fs from 'node:fs';
import { resolve } from 'node:path';

const basedir = resolve(__dirname, '../../libs/ee/configs/environment');
const config = resolve(basedir, 'environment');

afterEach(() => {
    jest.restoreAllMocks();
});

it.each([false, true])(
    'keeps both EE imports on the initial config (generated file present: %s)',
    (generated) => {
        jest.isolateModules(() => {
            const existsSync = jest
                .spyOn(fs, 'existsSync')
                .mockReturnValue(generated);
            const resolver = require('../../jest-resolver.cjs');
            const defaultResolver = (request: string) =>
                resolve(basedir, request);
            const options = { basedir, defaultResolver };
            const expected = generated ? config : `${config}.dev.ts`;

            expect(resolver(config, options)).toBe(expected);
            // Docker can create environment.ts between the two imports.
            existsSync.mockReturnValue(true);
            expect(resolver('./environment', options)).toBe(expected);
        });
    },
);

it('loads the same EE environment through the alias and the index', () => {
    const expected = fs.existsSync(`${config}.ts`)
        ? `${config}.ts`
        : `${config}.dev.ts`;
    expect(require.resolve('@libs/ee/configs/environment/environment')).toBe(
        expected,
    );
    expect(require('@libs/ee/configs/environment').environment).toBe(
        require(expected).environment,
    );
});
