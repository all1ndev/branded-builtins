import type { Table } from "./types.mts";

export const header = `
/// <reference path="../shared/web.ts" preserve="true" />

// Augmentations for APIs in TypeScript's "dom" lib.
`;

export const prelude = `
// Exported only so declaration emit can name them.
// A mark's start time is whatever number its caller passed, so only resource entries brand it.
export type BrandedPerformanceEntry = PerformanceEntry & { readonly duration: Milliseconds };
export type BrandedPerformanceResourceTiming = PerformanceResourceTiming &
	BrandedPerformanceEntry & {
		readonly startTime: PerformanceTimestamp;
		readonly transferSize: Bytes;
		readonly encodedBodySize: Bytes;
		readonly decodedBodySize: Bytes;
	};
`;

const entries = {
	getEntries: { signatures: ["(): BrandedPerformanceEntry[]"] },
	getEntriesByName: { signatures: ["(name: string, type?: string): BrandedPerformanceEntry[]"] },
	getEntriesByType: {
		signatures: [
			'(type: "resource"): BrandedPerformanceResourceTiming[]',
			"(type: string): BrandedPerformanceEntry[]",
		],
	},
};
const measured = "PerformanceMeasure & { readonly startTime: PerformanceTimestamp; readonly duration: Milliseconds }";
const seconds = { signatures: ["(): Seconds"] };
const wellFormedText = { signatures: ["(): Promise<WellFormedString>"] };

export default {
	"Crypto#randomUUID": { signatures: ["(): UUID"] },
	"Performance#now": { signatures: ["(): PerformanceTimestamp"] },
	"Performance#mark": {
		comment: "A caller-supplied start time keeps the brand only if it already has it.",
		signatures: [
			"(markName: string, markOptions?: PerformanceMarkOptions & { startTime?: PerformanceTimestamp | undefined }): PerformanceMark & { readonly startTime: PerformanceTimestamp }",
		],
	},
	"Performance#measure": {
		comment: [
			"A named start mark can carry a caller's start time, so only a measure from the time origin or",
			"from a branded start keeps startTime branded.",
		].join("\n"),
		signatures: [
			`(measureName: string): ${measured}`,
			`(measureName: string, measureOptions: PerformanceMeasureOptions & { start: PerformanceTimestamp }): ${measured}`,
			"(measureName: string, startOrMeasureOptions?: string | PerformanceMeasureOptions, endMark?: string): PerformanceMeasure & { readonly duration: Milliseconds }",
		],
	},
	"Performance#getEntries": entries.getEntries,
	"Performance#getEntriesByName": entries.getEntriesByName,
	"Performance#getEntriesByType": entries.getEntriesByType,
	"PerformanceObserverEntryList#getEntries": entries.getEntries,
	"PerformanceObserverEntryList#getEntriesByName": entries.getEntriesByName,
	"PerformanceObserverEntryList#getEntriesByType": entries.getEntriesByType,
	"PerformanceObserver#takeRecords": { signatures: ["(): BrandedPerformanceEntry[]"] },
	"IdleDeadline#timeRemaining": { signatures: ["(): Milliseconds"] },

	"WindowOrWorkerGlobalScope#setTimeout": {
		comment: [
			"Only the Window and worker methods: in a project that also loads @types/node, the global",
			"setTimeout() may be Node's, which returns a Timeout object.",
		].join("\n"),
		signatures: ["(handler: TimerHandler, timeout?: number, ...arguments: any[]): TimerId"],
	},
	"WindowOrWorkerGlobalScope#setInterval": {
		signatures: ["(handler: TimerHandler, timeout?: number, ...arguments: any[]): TimerId"],
	},
	"AnimationFrameProvider#requestAnimationFrame": {
		signatures: ["(callback: FrameRequestCallback): AnimationFrameId"],
	},
	"Window#requestIdleCallback": {
		signatures: ["(callback: IdleRequestCallback, options?: IdleRequestOptions): IdleCallbackId"],
	},
	"requestAnimationFrame": { signatures: ["(callback: FrameRequestCallback): AnimationFrameId"] },
	"requestIdleCallback": {
		signatures: ["(callback: IdleRequestCallback, options?: IdleRequestOptions): IdleCallbackId"],
	},

	"TimeRanges#start": {
		comment: "Media and SVG animation timelines count in seconds.",
		signatures: ["(index: number): Seconds"],
	},
	"TimeRanges#end": { signatures: ["(index: number): Seconds"] },
	"SVGAnimationElement#getCurrentTime": seconds,
	"SVGAnimationElement#getStartTime": seconds,
	"SVGAnimationElement#getSimpleDuration": seconds,
	"SVGSVGElement#getCurrentTime": seconds,
	"AudioContext#getOutputTimestamp": {
		signatures: ["(): AudioTimestamp & { contextTime?: Seconds; performanceTime?: PerformanceTimestamp }"],
	},

	"AudioData#allocationSize": { signatures: ["(options: AudioDataCopyToOptions): Bytes"] },
	"VideoFrame#allocationSize": { signatures: ["(options?: VideoFrameCopyToOptions): Bytes"] },
	"StorageManager#estimate": { signatures: ["(): Promise<StorageEstimate & { quota?: Bytes; usage?: Bytes }>"] },
	"TextEncoder#encodeInto": {
		comment: "`read` counts UTF-16 code units, so it stays a plain number.",
		signatures: [
			"(source: string, destination: Uint8Array<ArrayBufferLike>): TextEncoderEncodeIntoResult & { written: Bytes }",
		],
	},

	"TextDecoder#decode": {
		comment:
			"Decoders replace invalid sequences with U+FFFD (or throw when fatal), so the result has no lone surrogates.",
		signatures: ["(input?: AllowSharedBufferSource, options?: TextDecodeOptions): WellFormedString"],
	},
	"Blob#text": wellFormedText,
	"Body#text": wellFormedText,

	"Location#toString": { signatures: ["(): AbsoluteUrl"] },
	"HTMLCanvasElement#toDataURL": {
		comment: '"data:," for a canvas with no pixels, which is still a data URL.',
		signatures: ["(type?: string, quality?: number): DataUrl"],
	},

	"Headers#[Symbol.iterator]": {
		comment: "Iteration lowercases the names.",
		signatures: ["(): HeadersIterator<[LowercaseHeaderName, string]>"],
	},
	"Headers#entries": { signatures: ["(): HeadersIterator<[LowercaseHeaderName, string]>"] },
	"Headers#keys": { signatures: ["(): HeadersIterator<LowercaseHeaderName>"] },
	"ImportMeta#resolve": { signatures: ["(specifier: string): AbsoluteUrl"] },

	"CSS.escape": { signatures: ["(ident: string): CssIdentifier"] },
} satisfies Table;
