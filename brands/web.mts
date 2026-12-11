import type { Table } from "./types.mts";

export const header = `
// Web API augmentations shared by the dom and node entries: both the DOM lib and @types/node
// declare these globals. Anything DOM-only belongs in dom/index.ts.
`;

export default {
	"URL#toString": { signatures: ["(): AbsoluteUrl"] },
	"URL#toJSON": { signatures: ["(): AbsoluteUrl"] },
	"URLSearchParams#toString": { signatures: ["(): FormUrlEncoded"] },
	"btoa": { signatures: ["(data: string): Base64"] },
	"atob": {
		comment: "Every code unit is at most 0xFF, so there are no lone surrogates.",
		signatures: ["(data: string): WellFormedString"],
	},
} satisfies Table;
