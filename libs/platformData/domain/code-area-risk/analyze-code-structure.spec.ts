import {
    analyzeCodeStructure,
    supportsCodeStructureAnalysis,
} from './analyze-code-structure';

describe('analyzeCodeStructure', () => {
    it.each([
        ['types.d.ts', 'export declare function example(): void;'],
        ['types.d.mts', 'export declare function example(): void;'],
        ['types.d.cts', 'export declare function example(): void;'],
        ['TYPES.D.MTS', 'export declare function example(): void;'],
        ['stubs.pyi', 'def example():\n    return 1\n'],
        ['proto.pb.go', 'package p\nfunc example() {}\n'],
        ['schema_generated.go', 'package p\nfunc example() {}\n'],
        ['pkg/zz_generated.deepcopy.go', 'package p\nfunc example() {}\n'],
    ])(
        'excludes declaration and generated file %s without parsing',
        async (filePath, content) => {
            expect(supportsCodeStructureAnalysis(filePath)).toBe(false);
            expect(await analyzeCodeStructure(filePath, content)).toBeNull();
        },
    );

    it.each(['source.ts', 'source.mts', 'source.cts', 'source.js', 'view.tsx'])(
        'measures JS/TS implementation file %s',
        async (filePath) => {
            expect(
                await analyzeCodeStructure(
                    filePath,
                    'export function example() { return true; }',
                ),
            ).toEqual({ functions: 1, functionsNeedingAttention: 0 });
        },
    );

    it('finds a deeply nested TS function without counting nested functions twice', async () => {
        const result = await analyzeCodeStructure(
            'src/service.ts',
            `function outer(a: boolean, b: boolean, c: boolean, d: boolean) {
                if (a) { if (b) { if (c) { if (d) { return true; } } } }
                const inner = () => 1;
                return inner();
            }`,
        );

        expect(result).toEqual({
            functions: 2,
            functionsNeedingAttention: 1,
        });
    });

    it('measures Python functions, flat elif chains, and nested complexity', async () => {
        const result = await analyzeCodeStructure(
            'PMTP/service.py',
            `def flat_elif(x):
    if x == 1:
        return 1
    elif x == 2:
        return 2
    elif x == 3:
        return 3
    elif x == 4:
        return 4
    return 0

def deep_nested(a, b, c, d):
    if a:
        if b:
            if c:
                if d:
                    return True
    helper = lambda v: v + 1
    return helper(1)
`,
        );

        expect(result).toEqual({
            functions: 3,
            functionsNeedingAttention: 1,
        });
    });

    it('measures Go functions, methods, and closures', async () => {
        const result = await analyzeCodeStructure(
            'internal/worker.go',
            `package internal

func simple(x int) int { return x }

type Worker struct{}

func (w Worker) Run(a, b, c, d bool) int {
    if a {
        if b {
            if c {
                if d {
                    return 1
                }
            }
        }
    }
    fn := func() int { return 0 }
    return fn()
}
`,
        );

        expect(result).toEqual({
            functions: 3,
            functionsNeedingAttention: 1,
        });
    });

    it('measures Swift functions, initializers, and closures', async () => {
        const result = await analyzeCodeStructure(
            'Sources/App/Service.swift',
            `struct Service {
    init() {}
    func check(_ a: Bool, _ b: Bool, _ c: Bool, _ d: Bool) -> Bool {
        if a {
            if b {
                if c {
                    if d {
                        return true
                    }
                }
            }
        }
        let fn = { (x: Int) in x + 1 }
        _ = fn(1)
        return false
    }
}
`,
        );

        expect(result).toEqual({
            functions: 3,
            functionsNeedingAttention: 1,
        });
    });

    it('measures Rust functions and closures', async () => {
        const result = await analyzeCodeStructure(
            'src/lib.rs',
            `pub fn run(a: bool, b: bool, c: bool, d: bool) -> i32 {
    if a {
        if b {
            if c {
                if d {
                    return 1;
                }
            }
        }
    }
    let f = |x: i32| x + 1;
    f(0)
}
`,
        );

        expect(result).toEqual({
            functions: 2,
            functionsNeedingAttention: 1,
        });
    });

    it('measures PHP functions, methods, and closures', async () => {
        const result = await analyzeCodeStructure(
            'src/Service.php',
            `<?php
class Service {
    public function handle($x) {
        return $x + 1;
    }
}
function deep($a, $b, $c, $d) {
    if ($a) {
        if ($b) {
            if ($c) {
                if ($d) {
                    return true;
                }
            }
        }
    }
    $fn = fn($x) => $x + 1;
    return $fn(1);
}
`,
        );

        expect(result).toEqual({
            functions: 3,
            functionsNeedingAttention: 1,
        });
    });

    it('returns null for unsupported, oversized, and syntax-invalid files', async () => {
        expect(
            await analyzeCodeStructure('README.md', '# Hello'),
        ).toBeNull();
        expect(
            await analyzeCodeStructure('src/service.ts', 'function broken('),
        ).toBeNull();
        expect(
            await analyzeCodeStructure('src/service.py', 'def broken(:\n'),
        ).toBeNull();
        expect(
            await analyzeCodeStructure('src/service.go', 'package main\nfunc ('),
        ).toBeNull();
        expect(
            await analyzeCodeStructure(
                'src/huge.py',
                'def f():\n    return 1\n' + ' '.repeat(150_000),
            ),
        ).toBeNull();
    });
});
