import type { Table } from "./types.mts";

// APIs in TypeScript's "es2024" lib and below, written into the lib copies.

export const prelude = `
// The primitive under a brand. Unbranded types, literal unions included, stay as they are.
type Unbranded<T> = T extends string & BrandTags<string>
	? string
	: T extends number & BrandTags<string>
		? number
		: T extends bigint & BrandTags<string>
			? bigint
			: T;
`;

const integerIfFinite = { signatures: ["(x: Finite): Integer"] };
const arraySearch = (returns: string) => ({
	signatures: [
		`(searchElement: Unbranded<T>, fromIndex?: number): ${returns}`,
		`(searchElement: T, fromIndex?: number): ${returns}`,
	],
});
const safeInteger = (parameters: string) => ({ signatures: [`(${parameters}): SafeInteger`] });
const epochMilliseconds = (parameters: string) => ({ signatures: [`(${parameters}): EpochMilliseconds`] });

export default {
	"Date.now": {
		comment: "Always a valid time value: an integer within ±8.64e15, so a safe one.",
		signatures: ["(): EpochMilliseconds & SafeInteger"],
	},
	"Date.parse": {
		comment: [
			"NaN for an unparsable string: the brand marks the unit, not validity. Number.isSafeInteger narrows",
			"a valid one to EpochMilliseconds & SafeInteger, as Date.now returns.",
		].join("\n"),
		signatures: ["(s: string): EpochMilliseconds"],
	},
	"Date.UTC": epochMilliseconds(
		"year: number, monthIndex?: number, date?: number, hours?: number, minutes?: number, seconds?: number, ms?: number",
	),
	"Date#getTime": epochMilliseconds(""),
	"Date#valueOf": epochMilliseconds(""),
	"Date#toISOString": {
		comment: "Throws a RangeError for an invalid date, so the brand always holds.",
		signatures: ["(): IsoUtcString"],
	},
	"Date#toJSON": { comment: "null for an invalid date.", signatures: ["(key?: any): IsoUtcString | null"] },
	"Date#toUTCString": {
		comment: 'A literal "Invalid Date" for an invalid date, so comparing with it narrows to HttpDate.',
		signatures: ['(): HttpDate | "Invalid Date"'],
	},
	"Date#getTimezoneOffset": { signatures: ["(): Minutes"] },
	"Date#setTime": { comment: "The setters return the new time value.", ...epochMilliseconds("time: number") },
	"Date#setMilliseconds": epochMilliseconds("ms: number"),
	"Date#setUTCMilliseconds": epochMilliseconds("ms: number"),
	"Date#setSeconds": epochMilliseconds("sec: number, ms?: number"),
	"Date#setUTCSeconds": epochMilliseconds("sec: number, ms?: number"),
	"Date#setMinutes": epochMilliseconds("min: number, sec?: number, ms?: number"),
	"Date#setUTCMinutes": epochMilliseconds("min: number, sec?: number, ms?: number"),
	"Date#setHours": epochMilliseconds("hours: number, min?: number, sec?: number, ms?: number"),
	"Date#setUTCHours": epochMilliseconds("hours: number, min?: number, sec?: number, ms?: number"),
	"Date#setDate": epochMilliseconds("date: number"),
	"Date#setUTCDate": epochMilliseconds("date: number"),
	"Date#setMonth": epochMilliseconds("month: number, date?: number"),
	"Date#setUTCMonth": epochMilliseconds("month: number, date?: number"),
	"Date#setFullYear": epochMilliseconds("year: number, month?: number, date?: number"),
	"Date#setUTCFullYear": epochMilliseconds("year: number, month?: number, date?: number"),

	"String#normalize": {
		signatures: [
			'(form: "NFC"): NfcString',
			'(form: "NFD"): NfdString',
			'(form: "NFKC"): NfkcString',
			'(form: "NFKD"): NfkdString',
			"// NFC is the default form.",
			"(): NfcString",
		],
	},
	"String#isWellFormed": { signatures: ["(): this is WellFormedString"] },
	"String#toWellFormed": { signatures: ["(): WellFormedString"] },
	"String#indexOf": {
		comment: "Strings are shorter than 2 ** 53, so their indexes are safe.",
		...safeInteger("searchString: string, position?: number"),
	},
	"String#lastIndexOf": safeInteger("searchString: string, position?: number"),
	"String#search": {
		comment: "A custom searcher can return anything, so only strings and RegExps are branded.",
		...safeInteger("regexp: string | RegExp"),
	},
	"String#codePointAt": { signatures: ["(pos: number): SafeInteger | undefined"] },

	"Array#includes": {
		comment:
			"Arrays are shorter than 2 ** 32, so their indexes and lengths are safe. An array of branded values\ncan be searched for a plain one.",
		...arraySearch("boolean"),
	},
	"Array#indexOf": arraySearch("SafeInteger"),
	"Array#lastIndexOf": arraySearch("SafeInteger"),
	"Array#findIndex": safeInteger("predicate: (value: T, index: number, obj: T[]) => unknown, thisArg?: any"),
	"Array#findLastIndex": safeInteger("predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: any"),
	"Array#push": safeInteger("...items: T[]"),
	"Array#unshift": safeInteger("...items: T[]"),
	"ReadonlyArray#includes": arraySearch("boolean"),
	"ReadonlyArray#indexOf": arraySearch("SafeInteger"),
	"ReadonlyArray#lastIndexOf": arraySearch("SafeInteger"),
	"ReadonlyArray#findIndex": safeInteger(
		"predicate: (value: T, index: number, obj: readonly T[]) => unknown, thisArg?: any",
	),
	"ReadonlyArray#findLastIndex": safeInteger(
		"predicate: (value: T, index: number, array: readonly T[]) => unknown, thisArg?: any",
	),

	"Number.isFinite": { signatures: ["(number: unknown): number is Finite"] },
	"Number.isInteger": { signatures: ["(number: unknown): number is Integer"] },
	"Number.isSafeInteger": { signatures: ["(number: unknown): number is SafeInteger"] },

	"Math.floor": {
		comment: [
			"Only for Finite input: Math.floor(Infinity) is Infinity and Math.floor(NaN) is NaN.",
			"Each original signature is restated last, because TypeScript reads the last overload when a",
			"function is passed as a value or reflected with ReturnType or Parameters.",
		].join("\n"),
		...integerIfFinite,
	},
	"Math.ceil": integerIfFinite,
	"Math.round": integerIfFinite,
	"Math.trunc": integerIfFinite,
	"Math.clz32": {
		comment: "Both convert their arguments to 32-bit integers, so even NaN gives an integer.",
		...safeInteger("x: number"),
	},
	"Math.imul": safeInteger("x: number, y: number"),

	"DataView#getInt8": safeInteger("byteOffset: number"),
	"DataView#getInt16": safeInteger("byteOffset: number, littleEndian?: boolean"),
	"DataView#getInt32": safeInteger("byteOffset: number, littleEndian?: boolean"),
	"DataView#getUint8": safeInteger("byteOffset: number"),
	"DataView#getUint16": safeInteger("byteOffset: number, littleEndian?: boolean"),
	"DataView#getUint32": safeInteger("byteOffset: number, littleEndian?: boolean"),

	"Intl.getCanonicalLocales": { signatures: ["(locale?: string | readonly string[]): LanguageTag[]"] },
	"Intl.supportedValuesOf": {
		signatures: ['(key: "timeZone"): TimeZoneId[]', '(key: "currency"): CurrencyCode[]'],
	},
	"Intl.Locale#toString": { signatures: ["(): LanguageTag"] },
	"Intl.DateTimeFormat#resolvedOptions": {
		comment: "Resolved locales are canonicalized, and currency codes uppercased.",
		signatures: ["(): ResolvedDateTimeFormatOptions & { locale: LanguageTag; timeZone: TimeZoneId }"],
	},
	"Intl.Collator#resolvedOptions": { signatures: ["(): ResolvedCollatorOptions & { locale: LanguageTag }"] },
	"Intl.NumberFormat#resolvedOptions": {
		signatures: ["(): ResolvedNumberFormatOptions & { locale: LanguageTag; currency?: CurrencyCode }"],
	},
	"Intl.PluralRules#resolvedOptions": { signatures: ["(): ResolvedPluralRulesOptions & { locale: LanguageTag }"] },
	"Intl.RelativeTimeFormat#resolvedOptions": {
		signatures: ["(): ResolvedRelativeTimeFormatOptions & { locale: LanguageTag }"],
	},
	"Intl.DisplayNames#resolvedOptions": { signatures: ["(): ResolvedDisplayNamesOptions & { locale: LanguageTag }"] },
	"Intl.ListFormat#resolvedOptions": { signatures: ["(): ResolvedListFormatOptions & { locale: LanguageTag }"] },
	"Intl.Segmenter#resolvedOptions": { signatures: ["(): ResolvedSegmenterOptions & { locale: LanguageTag }"] },
	"Intl.DateTimeFormat.supportedLocalesOf": {
		comment: "The other formatters' constructors are anonymous types, which a key can't name.",
		signatures: ["(locales: LocalesArgument, options?: DateTimeFormatOptions): LanguageTag[]"],
	},
	"Intl.Collator.supportedLocalesOf": {
		signatures: ["(locales: LocalesArgument, options?: CollatorOptions): LanguageTag[]"],
	},
	"Intl.NumberFormat.supportedLocalesOf": {
		signatures: ["(locales: LocalesArgument, options?: NumberFormatOptions): LanguageTag[]"],
	},
	"Intl.PluralRules.supportedLocalesOf": {
		signatures: ['(locales: LocalesArgument, options?: { localeMatcher?: "lookup" | "best fit" }): LanguageTag[]'],
	},

	"JSON.stringify": {
		signatures: [
			"(value: any, replacer?: (this: any, key: string, value: any) => any, space?: string | number): Json",
			"(value: any, replacer?: (number | string)[] | null, space?: string | number): Json",
		],
	},

	"encodeURIComponent": { signatures: ["(uriComponent: string | number | boolean): EncodedUriComponent"] },
	"encodeURI": { signatures: ["(uri: string): EncodedUri"] },

	"Math.sign": integerIfFinite,
	"Array#keys": { signatures: ["(): ArrayIterator<SafeInteger>"] },
	"Array#entries": { signatures: ["(): ArrayIterator<[SafeInteger, T]>"] },
	"ReadonlyArray#keys": { signatures: ["(): ArrayIterator<SafeInteger>"] },
	"ReadonlyArray#entries": { signatures: ["(): ArrayIterator<[SafeInteger, T]>"] },
	"RegExp#exec": {
		comment: "A match's index is a position in the input string.",
		signatures: ["(string: string): (RegExpExecArray & { index: SafeInteger }) | null"],
	},
	"String#match": {
		comment: "Only strings and RegExps: a custom matcher can return anything. A global match has no index.",
		signatures: ["(regexp: string | RegExp): (RegExpMatchArray & { index?: SafeInteger }) | null"],
	},
	"String#matchAll": {
		signatures: ["(regexp: RegExp): RegExpStringIterator<RegExpExecArray & { index: SafeInteger }>"],
	},

	// Properties of objects only the runtime creates.
	"ArrayBuffer": { properties: { byteLength: "Bytes", maxByteLength: "Bytes" } },
	"SharedArrayBuffer": { properties: { byteLength: "Bytes", maxByteLength: "Bytes" } },
} satisfies Table;
