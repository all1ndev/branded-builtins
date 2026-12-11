import type { Table } from "./types.mts";

// APIs added in TypeScript's "es2025" lib, written into the lib copies.

export default {
	"RegExp.escape": { signatures: ["(string: string): RegExpSource"] },
	"Intl.DurationFormat#resolvedOptions": {
		signatures: ["(): ResolvedDurationFormatOptions & { locale: LanguageTag }"],
	},
} satisfies Table;
