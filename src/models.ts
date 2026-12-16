// Picking and resolving the swarm's model: available models, config/prompt mentions, and the
// "Change swarm model" picker. The session's own model is never changed by any of this.

/** The parts of a Pi model the swarm needs (Pi's Model satisfies this structurally). */
export interface ModelLike {
	id: string;
	provider: string;
	type?: string;
	contextWindow?: number;
	maxTokens?: number;
	cost?: { input?: number; output?: number };
}

/** The slice of Pi's ExtensionContext used for model lookup. */
export interface ModelContext {
	model?: ModelLike;
	modelRegistry?: {
		getAvailable?: () => ModelLike[];
		getAll?: () => ModelLike[];
	};
	scopedModels?: readonly { model: ModelLike }[];
}

const isChat = (m: ModelLike): boolean => m.type === undefined || m.type === "chat";

const unique = (models: readonly ModelLike[]): ModelLike[] => {
	const seen = new Set<string>();
	return models.filter((m) => {
		const key = `${m.provider}/${m.id}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
};

/**
 * Every model the session's registry knows, preferring those with usable credentials. Falls back to
 * the whole catalog when no available list is exposed (an offline/test registry).
 */
export function allModels(ctx: ModelContext): ModelLike[] {
	const reg = ctx.modelRegistry;
	const available = reg?.getAvailable?.().filter(isChat) ?? [];
	if (available.length) return unique(available);
	const all = reg?.getAll?.().filter(isChat) ?? [];
	return unique(all);
}

/**
 * Models offered in the plan card's picker: the session's scoped models (the same set `/model`
 * shows when enabledModels/--models is configured), else every available model.
 */
export function modelChoices(ctx: ModelContext): ModelLike[] {
	const scoped = ctx.scopedModels?.map((s) => s.model).filter(isChat) ?? [];
	return unique(scoped.length ? scoped : allModels(ctx));
}

export const modelKey = (m: Pick<ModelLike, "provider" | "id">): string => `${m.provider}/${m.id}`;

/**
 * Resolve a configured model id against the session's models. Accepts `provider/model`, a bare
 * model id (when unique, or when the session's provider matches), and is case-insensitive as a
 * fallback. Returns undefined when the spec matches nothing.
 */
export function resolveModelSpec(ctx: ModelContext, spec: string): ModelLike | undefined {
	const want = spec.trim();
	if (!want) return undefined;
	const models = allModels(ctx);
	const lower = want.toLowerCase();
	const find = (pred: (m: ModelLike) => boolean): ModelLike[] => models.filter(pred);
	const pick = (hits: ModelLike[]): ModelLike | undefined => {
		if (hits.length === 1) return hits[0];
		if (hits.length > 1) {
			const sessionProvider = ctx.model?.provider;
			const same = sessionProvider ? hits.filter((m) => m.provider === sessionProvider) : [];
			if (same.length === 1) return same[0];
		}
		return undefined;
	};
	// Exact provider/model, then a bare model id.
	const exact = pick(find((m) => `${m.provider}/${m.id}` === want)) ?? pick(find((m) => m.id === want));
	if (exact) return exact;
	const loose =
		pick(find((m) => `${m.provider}/${m.id}`.toLowerCase() === lower)) ??
		pick(find((m) => m.id.toLowerCase() === lower));
	if (loose) return loose;
	// A pinned HF id may be named without its pin: `org/model` for `org/model:provider`.
	return pick(
		find(
			(m) =>
				m.id.replace(/:[^:/]+$/, "").toLowerCase() === lower ||
				`${m.provider}/${m.id}`.replace(/:[^:/]+$/, "").toLowerCase() === lower,
		),
	);
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const mentionTokens = (m: ModelLike): string[] => {
	const tokens = new Set<string>([`${m.provider}/${m.id}`, m.id]);
	const slash = m.id.lastIndexOf("/");
	if (slash >= 0) {
		const tail = m.id.slice(slash + 1);
		if (tail.length >= 3) tokens.add(tail);
	}
	// A pinned HF id may be named without its pin when that is unambiguous; handled by the caller.
	return [...tokens].filter((t) => t.length >= 3);
};

/**
 * A model named in a user prompt (goal), e.g. `use qwen4-35b-a3b for the workers`, matched against
 * the session's available models. Longest match wins; ambiguous matches are ignored.
 */
export function modelMention(text: string, ctx: ModelContext): ModelLike | undefined {
	const models = allModels(ctx);
	const hits: { model: ModelLike; len: number }[] = [];
	for (const model of models) {
		let best = 0;
		for (const token of mentionTokens(model)) {
			const re = new RegExp(`(?<![A-Za-z0-9_.:/-])${escapeRe(token)}(?![A-Za-z0-9_.:/-])`, "i");
			if (re.test(text)) best = Math.max(best, token.length);
		}
		if (best) hits.push({ model, len: best });
	}
	if (!hits.length) return undefined;
	const longest = Math.max(...hits.map((h) => h.len));
	const top = hits.filter((h) => h.len === longest).map((h) => h.model);
	return top.length === 1 ? top[0] : undefined;
}
