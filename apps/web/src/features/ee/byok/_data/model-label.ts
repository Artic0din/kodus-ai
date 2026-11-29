/**
 * Human label for a model id — the web-local mirror of the backend
 * `formatModelLabel` (libs/llm/providers/kernel/model-label.ts). Kept as its own
 * tiny copy ON PURPOSE: importing a VALUE from `@libs/*` into apps/web breaks the
 * isolated web prod build (the Dockerfile.web copies libs à la carte). It never
 * invents words — the label is the id, segmented and cased — so a curated pick,
 * a live-listed id, or a manually typed one all render consistently.
 *
 *   formatModelLabel('kimi-k2.6')                   → 'Kimi K2.6'
 *   formatModelLabel('deepseek/deepseek-v4-pro')    → 'Deepseek V4 Pro'
 *   formatModelLabel('claude-sonnet-4-6')           → 'Claude Sonnet 4.6'
 *   formatModelLabel('gpt-5.4')                      → 'GPT 5.4'
 *   formatModelLabel('accounts/fireworks/models/glm-5p3-flash') → 'GLM 5.3 Flash'
 *   formatModelLabel('.../deepseek-v4-flash-0731')  → 'Deepseek V4 Flash'
 *
 * Fireworks spells versions with `p` (`5p3`, `k2p7`) and pins a snapshot date
 * (`-0731`); both are the same model everyone else calls "5.3" / "K2.7", so the
 * label reads them that way.
 */
const ACRONYMS = new Set([
    "gpt",
    "glm",
    "llm",
    "ai",
    "api",
    "sdk",
    "ui",
    "ocr",
]);

export function formatModelLabel(id: string): string {
    if (typeof id !== "string") return "";
    // Deep-pathed ids (e.g. "accounts/fireworks/models/x") name the model in the
    // last segment; the path prefix is routing, not identity.
    const last = id.slice(id.lastIndexOf("/") + 1);
    const tokens = last.split("-").filter(Boolean);
    // A trailing -YYYY-MM-DD snapshot date (`gpt-4o-2024-08-06`) is a pin too;
    // drop it before the version join so month and day don't fuse into "08.06".
    if (
        tokens.length > 3 &&
        /^(19|20)\d{2}$/.test(tokens[tokens.length - 3]) &&
        /^(0[1-9]|1[0-2])$/.test(tokens[tokens.length - 2]) &&
        /^(0[1-9]|[12]\d|3[01])$/.test(tokens[tokens.length - 1])
    ) {
        tokens.splice(-3);
    }
    // A trailing MMDD snapshot date is a pin, not a name (`-0731`, `-0813`).
    if (
        tokens.length > 1 &&
        /^(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(tokens[tokens.length - 1])
    ) {
        tokens.pop();
    }
    // Anthropic spells a version with hyphens (`claude-sonnet-4-6`): two bare
    // numbers side by side are one dotted version, "4.6", not two words.
    const words: string[] = [];
    for (const tok of tokens) {
        const prev = words.at(-1);
        if (
            prev !== undefined &&
            /^\d{1,2}$/.test(prev) &&
            /^\d{1,2}$/.test(tok)
        ) {
            words.pop();
            words.push(`${prev}.${tok}`);
        } else {
            words.push(tok);
        }
    }
    return words
        .map((tok) => tok.replace(/^([kv]?\d+)p(\d+)$/i, "$1.$2"))
        .map((tok) =>
            ACRONYMS.has(tok.toLowerCase())
                ? tok.toUpperCase()
                : tok.charAt(0).toUpperCase() + tok.slice(1),
        )
        .join(" ");
}

/** A model id, and the connection it runs on when the ids span several. */
export type LabeledId = { id: string; connection?: string };

/**
 * The label drops a snapshot pin and a path prefix, so different ids can read
 * the same: a pin and its alias (`deepseek-v4.1-flash`, `-1017`), or two
 * routes on one gateway (`openai/gpt-4o`, `azure/gpt-4o`). Those carry their
 * id; labels nobody else has are unchanged. Across connections the prefix is
 * routing, not identity: `gpt-5.4` on OpenAI and `openai/gpt-5.4` on
 * OpenRouter are the same model, and the connection tells them apart. Ids
 * given without a connection all count as one. `nameOf` swaps in another
 * label, such as a provider's own listing name.
 */
export function modelLabeler(
    ids: Iterable<string | LabeledId | undefined | null>,
    nameOf: (id: string) => string = formatModelLabel,
) {
    const lastSegment = (id: string) => id.slice(id.lastIndexOf("/") + 1);
    type LabelIndex = {
        segment: string;
        idByConnection: Map<string | undefined, string>;
        clashes: boolean;
    };
    const byLabel = new Map<string, LabelIndex>();
    for (const entry of ids) {
        if (!entry) continue;
        const { id, connection } =
            typeof entry === "string" ? { id: entry } : entry;
        if (typeof id !== "string") continue;
        const label = nameOf(id);
        const segment = lastSegment(id);
        let group = byLabel.get(label);
        if (!group) {
            group = { segment, idByConnection: new Map(), clashes: false };
            byLabel.set(label, group);
        }
        const sameConnection = group.idByConnection.get(connection);
        if (
            segment !== group.segment ||
            (sameConnection !== undefined && sameConnection !== id)
        ) {
            group.clashes = true;
        }
        group.idByConnection.set(connection, id);
    }
    const hasClash = (label: string, id: string, connection?: string) => {
        const group = byLabel.get(label);
        if (!group || typeof id !== "string") return false;
        const sameConnection = group.idByConnection.get(connection);
        return (
            group.clashes ||
            group.segment !== lastSegment(id) ||
            (sameConnection !== undefined && sameConnection !== id)
        );
    };
    const shares = (id: string, connection?: string) =>
        hasClash(nameOf(id), id, connection);
    const labelOf = (id: string, connection?: string): string => {
        const label = nameOf(id);
        return hasClash(label, id, connection) ? `${label} (${id})` : label;
    };
    return Object.assign(labelOf, { shares });
}
