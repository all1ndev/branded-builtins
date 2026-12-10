import type { Table } from "./types.mts";

export default {
	"fs.readFileSync": {
		signatures: [
			"<E extends TextEncoding | BinaryEncoding>(path: PathOrFileDescriptor, options: E | { encoding: E; flag?: string | undefined }): Encoded<E>",
		],
	},
	"fs.statSync": { returns: { Stats: "BrandedStats" } },
} satisfies Table;
