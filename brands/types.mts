// The format of a brand table. Each key names an API as code reaches it ("Math.floor",
// "fs.readFileSync"); scripts/generate.mjs finds where each supported version declares it.

export type Entry = (
	| {
			// Branded overloads, written as they would appear after the API's name. They go before the
			// original's last signature, which the generator restates when their parameters differ.
			signatures: string[];
	  }
	| {
			// Copies every original overload whose return type is made of these types (and undefined),
			// with each one swapped for its branded alias.
			returns: Record<string, string>;
	  }
) & {
	// Written above the group as a line comment.
	comment?: string;
};

export type Table = Record<string, Entry>;
