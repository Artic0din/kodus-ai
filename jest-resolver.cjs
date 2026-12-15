const { existsSync } = require('node:fs');
const { resolve } = require('node:path');

const eeEnvironment = resolve(
    __dirname,
    'libs/ee/configs/environment/environment',
);
// Keep both imports on the same config if Docker starts during the test run.
const useDevEnvironment = !existsSync(`${eeEnvironment}.ts`);

/**
 * Custom Jest resolver that handles ESM-style .js imports to .ts files
 * This is needed because local TS sources (the shared `@libs/*` modules) use
 * .js extensions in imports (ESM style) but we want Jest to resolve them to the
 * corresponding .ts files
 */
module.exports = (request, options) => {
    // Jest expands @libs to an absolute path. The EE index uses ./environment.
    if (
        useDevEnvironment &&
        request.endsWith('environment') &&
        resolve(options.basedir, request) === eeEnvironment
    ) {
        return options.defaultResolver(`${eeEnvironment}.dev.ts`, options);
    }

    // Handle .js to .ts resolution for local TS packages
    if (request.endsWith('.js') && !request.includes('node_modules')) {
        const tsRequest = request.replace(/\.js$/, '.ts');
        try {
            return options.defaultResolver(tsRequest, options);
        } catch {
            // If .ts doesn't exist, fall back to original request
        }
    }

    return options.defaultResolver(request, options);
};
