import type { Table } from "./types.mts";

export const header = `
/// <reference path="../es2024/index.ts" preserve="true" />

// Augmentations for APIs added in TypeScript's "es2025" lib.
`;

export default {
	"RegExp.escape": { signatures: ["(string: string): RegExpSource"] },
	"Intl.DurationFormat#resolvedOptions": {
		signatures: ["(): ResolvedDurationFormatOptions & { locale: LanguageTag }"],
	},
} satisfies Table;
