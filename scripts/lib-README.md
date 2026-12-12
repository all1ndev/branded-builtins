# @branded-types/lib-\*

**TypeScript's lib files with the brands of [`@branded-types/builtins`](https://github.com/all1ndev/branded-types#readme) built in.**

Each package replaces one of TypeScript's `@typescript/lib-*` packages: it holds copies of the lib files where an ES, DOM or web brand lands, with the types rewritten in place. With `libReplacement` on, TypeScript loads them instead of its own files, and its own copy of every file a package doesn't hold:

```ts
Date.now(); // EpochMilliseconds
JSON.stringify(value); // Json
new URL(href).toString(); // AbsoluteUrl, with the DOM lib
```

Versions follow DefinitelyTyped's scheme: the major and minor are TypeScript's, and the patch goes up with each release of a package, for a new TypeScript release or a brand change. A package's description names the TypeScript release it copies.

## Packages

Install the packages for every lib your `lib` setting loads, each in place of the `@typescript/lib-*` package with the same suffix:

| Your `lib` loads           | Packages                                                                                                                                                                                                                                                                                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `es2024` (and every `lib`) | `@branded-types/lib-es5`, `@branded-types/lib-es2015`, `@branded-types/lib-es2016`, `@branded-types/lib-es2017`, `@branded-types/lib-es2018`, `@branded-types/lib-es2020`, `@branded-types/lib-es2021`, `@branded-types/lib-es2022`, `@branded-types/lib-es2023`, `@branded-types/lib-es2024` |
| `es2025`                   | also `@branded-types/lib-es2025`                                                                                                                                                                                                                                                              |
| `es2026`                   | also `@branded-types/lib-es2025`, `@branded-types/lib-es2026`                                                                                                                                                                                                                                 |
| `esnext`                   | also `@branded-types/lib-es2025`, `@branded-types/lib-es2026`, `@branded-types/lib-esnext`                                                                                                                                                                                                    |
| `dom`                      | also `@branded-types/lib-dom`                                                                                                                                                                                                                                                                 |

A lib whose package you leave out keeps its plain types.

## Install

Install each package as an npm alias, at a version with your TypeScript's major and minor, next to `@branded-types/builtins`. For `lib: ["es2024", "dom"]`:

```json
{
	"devDependencies": {
		"@branded-types/builtins": "^0.9.0",
		"@typescript/lib-es5": "npm:@branded-types/lib-es5@7.1.3-rc",
		"@typescript/lib-es2015": "npm:@branded-types/lib-es2015@7.1.3-rc",
		"@typescript/lib-es2016": "npm:@branded-types/lib-es2016@7.1.3-rc",
		"@typescript/lib-es2017": "npm:@branded-types/lib-es2017@7.1.3-rc",
		"@typescript/lib-es2018": "npm:@branded-types/lib-es2018@7.1.3-rc",
		"@typescript/lib-es2020": "npm:@branded-types/lib-es2020@7.1.3-rc",
		"@typescript/lib-es2021": "npm:@branded-types/lib-es2021@7.1.3-rc",
		"@typescript/lib-es2022": "npm:@branded-types/lib-es2022@7.1.3-rc",
		"@typescript/lib-es2023": "npm:@branded-types/lib-es2023@7.1.3-rc",
		"@typescript/lib-es2024": "npm:@branded-types/lib-es2024@7.1.3-rc",
		"@typescript/lib-dom": "npm:@branded-types/lib-dom@7.1.3-rc"
	}
}
```

Turn on `libReplacement`:

```json
{
	"compilerOptions": {
		"lib": ["es2024", "dom"],
		"libReplacement": true
	}
}
```

TypeScript looks for the packages in the `node_modules` next to your `tsconfig.json`. With Node.js, add [`@branded-types/node`](https://github.com/all1ndev/branded-types/tree/main/packages/node#readme) as usual. Requires TypeScript 7.1.

## Branded APIs

Everything [API.md](https://github.com/all1ndev/branded-types/blob/main/packages/builtins/API.md) lists for JavaScript and the DOM. Written in place, a branded overload replaces the original with the same parameters, so an overloaded method reflected through its last overload keeps the brand (`"".search.call(text, /x/)` is a `SafeInteger`), and hovers list each overload once. Read-only properties of objects the runtime creates, such as `Blob#size` and `performance.timeOrigin`, are branded too.

## Caveats

- **One TypeScript minor per version.** Lib files change between minors, so each version peers on the TypeScript minor it was copied from. Update the aliases with TypeScript.
- **One alias per lib.** TypeScript looks up one package per lib name, so there's no single package to install.

## License

Apache-2.0, like TypeScript, whose lib files, license and notice each package keeps.
