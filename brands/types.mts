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
	| {
			// For a key naming an interface or class: each property's branded type, which replaces the
			// declared one in the @types/node copy (packages/branded-types-node). Augmentations can't retype a
			// property, so the augmentation entries skip these.
			properties: Record<string, string>;
	  }
) & {
	// Line comments above the group, or above its interface or namespace when the entry is the
	// first one there.
	comment?: string;
	// The targets that have the API, when not all of them do. On any other target the generator
	// fails when the API is missing.
	only?: string[];
};

export type Table = Record<string, Entry>;
