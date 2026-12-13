import * as fs from 'node:fs';
import * as path from 'node:path';
import * as v8 from 'node:v8';
import * as ts from 'typescript';
import Parser = require('web-tree-sitter');

export const CODE_STRUCTURE_ANALYZER_VERSION = 2;

const MAX_CONTENT_LENGTH = 150_000;
const MAX_FUNCTION_LINES = 80;
const MAX_FUNCTION_DECISIONS = 12;
const MAX_FUNCTION_NESTING = 4;

export interface CodeStructureResult {
    functions: number;
    functionsNeedingAttention: number;
}

const JS_TS_FILE = /\.[cm]?[jt]sx?$/i;
const JS_TS_DECLARATION_FILE = /\.d\.[cm]?ts$/i;

interface TreeSitterLanguageSpec {
    readonly id: string;
    readonly wasmName: string;
    readonly extensions: RegExp;
    readonly excludePatterns?: readonly RegExp[];
    readonly functionNodes: ReadonlySet<string>;
    /** Function nodes whose body is the node itself rather than a `body` field. */
    readonly selfBodyFunctionNodes?: ReadonlySet<string>;
    readonly branchNodes: ReadonlySet<string>;
    /**
     * Branch clauses that Tree-sitter nests inside a parent `if_statement`
     * (e.g. Python `elif_clause`, PHP `else_if_clause`). They count as a
     * decision at the parent `if`'s nesting level instead of adding an extra
     * level of nesting.
     */
    readonly flatBranchNodes?: ReadonlySet<string>;
}

const TREE_SITTER_LANGUAGES: readonly TreeSitterLanguageSpec[] = [
    {
        id: 'python',
        wasmName: 'tree-sitter-python.wasm',
        extensions: /\.py$/i,
        functionNodes: new Set(['function_definition', 'lambda']),
        branchNodes: new Set([
            'if_statement',
            'for_statement',
            'while_statement',
            'except_clause',
            'case_clause',
            'conditional_expression',
        ]),
        flatBranchNodes: new Set(['elif_clause']),
    },
    {
        id: 'go',
        wasmName: 'tree-sitter-go.wasm',
        extensions: /\.go$/i,
        excludePatterns: [
            /\.pb\.go$/i,
            /_generated\.go$/i,
            /(?:^|\/)zz_generated\.[^/]+\.go$/i,
        ],
        functionNodes: new Set([
            'function_declaration',
            'method_declaration',
            'func_literal',
        ]),
        branchNodes: new Set([
            'if_statement',
            'for_statement',
            'expression_case',
            'type_case',
            'communication_case',
        ]),
    },
    {
        id: 'swift',
        wasmName: 'tree-sitter-swift.wasm',
        extensions: /\.swift$/i,
        functionNodes: new Set([
            'function_declaration',
            'init_declaration',
            'lambda_literal',
        ]),
        selfBodyFunctionNodes: new Set(['lambda_literal']),
        branchNodes: new Set([
            'if_statement',
            'guard_statement',
            'for_statement',
            'while_statement',
            'repeat_while_statement',
            'switch_entry',
            'catch_block',
            'ternary_expression',
        ]),
    },
    {
        id: 'rust',
        wasmName: 'tree-sitter-rust.wasm',
        extensions: /\.rs$/i,
        functionNodes: new Set(['function_item', 'closure_expression']),
        branchNodes: new Set([
            'if_expression',
            'for_expression',
            'while_expression',
            'loop_expression',
            'match_arm',
        ]),
    },
    {
        id: 'php',
        wasmName: 'tree-sitter-php.wasm',
        extensions: /\.php$/i,
        functionNodes: new Set([
            'function_definition',
            'method_declaration',
            'anonymous_function_creation_expression',
            'arrow_function',
        ]),
        branchNodes: new Set([
            'if_statement',
            'for_statement',
            'foreach_statement',
            'while_statement',
            'do_statement',
            'case_statement',
            'catch_clause',
            'conditional_expression',
        ]),
        flatBranchNodes: new Set(['else_if_clause']),
    },
];

let parserInitPromise: Promise<void> | null = null;
let wasmTieringDisabled = false;
const parserCache = new Map<string, Promise<Parser>>();

function disableWasmTierUpForLargeGrammars(): void {
    if (wasmTieringDisabled) return;
    wasmTieringDisabled = true;
    // tree-sitter-swift.wasm's large lexer state machine triggers a V8
    // Turboshaft Zone OOM (SIGTRAP) during background tier-up on Node 24.
    // Keeping V8 on its Liftoff baseline compiler avoids the crash in both
    // tests and production workers without requiring process CLI flags.
    try {
        v8.setFlagsFromString(
            '--liftoff-only --no-wasm-tier-up --no-wasm-dynamic-tiering',
        );
    } catch {
        // Ignore on runtimes that do not recognize these V8 flags.
    }
}

function findTreeSitterLanguage(filePath: string): TreeSitterLanguageSpec | null {
    for (const spec of TREE_SITTER_LANGUAGES) {
        if (!spec.extensions.test(filePath)) continue;
        if (spec.excludePatterns?.some((pattern) => pattern.test(filePath))) {
            return null;
        }
        return spec;
    }
    return null;
}

function isJsTsSourceFile(filePath: string): boolean {
    return JS_TS_FILE.test(filePath) && !JS_TS_DECLARATION_FILE.test(filePath);
}

export function supportsCodeStructureAnalysis(filePath: string): boolean {
    return isJsTsSourceFile(filePath) || findTreeSitterLanguage(filePath) !== null;
}

function resolveWasmPath(wasmName: string): string {
    const roots = [process.cwd(), __dirname];
    for (const start of roots) {
        let dir = path.resolve(start);
        for (;;) {
            const candidate = path.join(
                dir,
                'node_modules',
                'tree-sitter-wasms',
                'out',
                wasmName,
            );
            if (fs.existsSync(candidate)) {
                return candidate;
            }
            const parent = path.dirname(dir);
            if (parent === dir) break;
            dir = parent;
        }
    }
    throw new Error(`Could not locate tree-sitter grammar ${wasmName}`);
}

async function getTreeSitterParser(
    spec: TreeSitterLanguageSpec,
): Promise<Parser> {
    const cached = parserCache.get(spec.id);
    if (cached) return cached;

    const loadPromise = (async () => {
        if (!parserInitPromise) {
            disableWasmTierUpForLargeGrammars();
            parserInitPromise = Parser.init().catch((error) => {
                parserInitPromise = null;
                throw error;
            });
        }
        await parserInitPromise;
        const wasmPath = resolveWasmPath(spec.wasmName);
        const language = await Parser.Language.load(wasmPath);
        const parser = new Parser();
        parser.setLanguage(language);
        return parser;
    })().catch((error) => {
        parserCache.delete(spec.id);
        throw error;
    });

    parserCache.set(spec.id, loadPromise);
    return loadPromise;
}

function isTsFunction(node: ts.Node): node is ts.FunctionLikeDeclaration {
    return (
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)
    );
}

function analyzeJsTsStructure(
    filePath: string,
    content: string,
): CodeStructureResult | null {
    const kind = /\.tsx$/i.test(filePath)
        ? ts.ScriptKind.TSX
        : /\.jsx$/i.test(filePath)
          ? ts.ScriptKind.JSX
          : /\.[cm]?ts$/i.test(filePath)
            ? ts.ScriptKind.TS
            : ts.ScriptKind.JS;
    const source = ts.createSourceFile(
        filePath,
        content,
        ts.ScriptTarget.Latest,
        true,
        kind,
    );
    const diagnostics = ts.transpileModule(content, {
        fileName: filePath,
        reportDiagnostics: true,
    }).diagnostics;
    if (
        diagnostics?.some(
            (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
        )
    ) {
        return null;
    }

    let functions = 0;
    let functionsNeedingAttention = 0;
    const visit = (node: ts.Node) => {
        if (isTsFunction(node) && node.body) {
            functions += 1;
            const startLine = source.getLineAndCharacterOfPosition(
                node.body.getStart(source),
            ).line;
            const endLine = source.getLineAndCharacterOfPosition(
                node.body.getEnd(),
            ).line;
            let decisions = 0;
            let maxNesting = 0;
            const inspect = (child: ts.Node, nesting: number) => {
                if (child !== node && isTsFunction(child)) return;
                const branch =
                    ts.isIfStatement(child) ||
                    ts.isForStatement(child) ||
                    ts.isForInStatement(child) ||
                    ts.isForOfStatement(child) ||
                    ts.isWhileStatement(child) ||
                    ts.isDoStatement(child) ||
                    ts.isCaseClause(child) ||
                    ts.isCatchClause(child) ||
                    ts.isConditionalExpression(child);
                if (branch) {
                    decisions += 1;
                    maxNesting = Math.max(maxNesting, nesting + 1);
                }
                ts.forEachChild(child, (next) =>
                    inspect(next, nesting + Number(branch)),
                );
            };
            inspect(node.body, 0);
            if (
                endLine - startLine + 1 >= MAX_FUNCTION_LINES ||
                decisions >= MAX_FUNCTION_DECISIONS ||
                maxNesting >= MAX_FUNCTION_NESTING
            ) {
                functionsNeedingAttention += 1;
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return { functions, functionsNeedingAttention };
}

function getTreeSitterFunctionBody(
    node: Parser.SyntaxNode,
    spec: TreeSitterLanguageSpec,
): Parser.SyntaxNode | null {
    const body = node.childForFieldName('body');
    if (body) return body;
    if (spec.selfBodyFunctionNodes?.has(node.type)) {
        return node;
    }
    return null;
}

async function analyzeTreeSitterStructure(
    spec: TreeSitterLanguageSpec,
    content: string,
): Promise<CodeStructureResult | null> {
    const parser = await getTreeSitterParser(spec);
    const tree = parser.parse(content);
    try {
        if (tree.rootNode.hasError()) {
            return null;
        }
        let functions = 0;
        let functionsNeedingAttention = 0;

        const visit = (node: Parser.SyntaxNode) => {
            if (spec.functionNodes.has(node.type)) {
                const body = getTreeSitterFunctionBody(node, spec);
                if (body) {
                    functions += 1;
                    const lines =
                        body.endPosition.row - body.startPosition.row + 1;
                    let decisions = 0;
                    let maxNesting = 0;

                    const inspect = (
                        child: Parser.SyntaxNode,
                        nesting: number,
                    ) => {
                        if (
                            child.id !== node.id &&
                            spec.functionNodes.has(child.type)
                        ) {
                            return;
                        }
                        const isFlatBranch =
                            spec.flatBranchNodes?.has(child.type) ?? false;
                        const isBranch = spec.branchNodes.has(child.type);
                        let childNesting = nesting;
                        if (isFlatBranch) {
                            decisions += 1;
                            maxNesting = Math.max(maxNesting, nesting);
                        } else if (isBranch) {
                            decisions += 1;
                            childNesting = nesting + 1;
                            maxNesting = Math.max(maxNesting, childNesting);
                        }
                        for (let i = 0; i < child.namedChildCount; i++) {
                            const next = child.namedChild(i);
                            if (next) inspect(next, childNesting);
                        }
                    };

                    inspect(body, 0);
                    if (
                        lines >= MAX_FUNCTION_LINES ||
                        decisions >= MAX_FUNCTION_DECISIONS ||
                        maxNesting >= MAX_FUNCTION_NESTING
                    ) {
                        functionsNeedingAttention += 1;
                    }
                }
            }
            for (let i = 0; i < node.namedChildCount; i++) {
                const child = node.namedChild(i);
                if (child) visit(child);
            }
        };

        visit(tree.rootNode);
        return { functions, functionsNeedingAttention };
    } finally {
        tree.delete();
    }
}

/** A deliberately small, auditable structural check, not CodeScene Code Health. */
export async function analyzeCodeStructure(
    filePath: string,
    content: string,
): Promise<CodeStructureResult | null> {
    if (content.length > MAX_CONTENT_LENGTH) {
        return null;
    }
    if (isJsTsSourceFile(filePath)) {
        return analyzeJsTsStructure(filePath, content);
    }
    const spec = findTreeSitterLanguage(filePath);
    if (!spec) {
        return null;
    }
    return analyzeTreeSitterStructure(spec, content);
}
