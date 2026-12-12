// The format of a brand table. Each key names an API as code reaches it ("Math.floor",
// "fs.readFileSync"); scripts/generate.mjs finds where each supported version declares it.

export type Entry = (
	| {
			// Branded overloads, written as they would appear after the API's name. They go before the
			// first original and replace the originals with the same parameters.
			signatures: string[];
			// Each overload that replaces an original in a later lib's file goes there instead, for one
			// that names a type only that lib declares. A lower lib then doesn't load it.
			inPlace?: true;
	  }
	| {
			// Copies every original overload whose return type is made of these types (and undefined),
			// with each one swapped for its branded alias.
			returns: Record<string, string>;
	  }
	| {
			// For a key naming an interface or class: each property's branded type, which replaces the
			// declared one.
			properties: Record<string, string>;
	  }
	| {
			// For a key naming a global constant (`NaN`): its branded type, which replaces the declared one.
			// Only for a constant the runtime makes read-only, whatever the declaration says.
			constant: string;
	  }
) & {
	// Why the entry brands what it does, for whoever edits the table. The copies leave it out, as
	// they do "// text" lines among the signatures.
	comment?: string;
	// The targets that have the API ("lib", "node26"), when not all of them do. On any other target
	// the generator fails when the API is missing.
	only?: string[];
};

export type Table = Record<string, Entry>;
