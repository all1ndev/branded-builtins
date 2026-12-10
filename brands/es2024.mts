import type { Table } from "./types.mts";

export default {
	"Math.floor": {
		comment: "Only for Finite input: Math.floor(Infinity) is Infinity and Math.floor(NaN) is NaN.",
		signatures: ["(x: Finite): Integer"],
	},
} satisfies Table;
