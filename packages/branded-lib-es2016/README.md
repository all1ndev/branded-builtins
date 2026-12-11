# @all1ndev/branded-lib-\*

**TypeScript's lib files with the brands of [`@all1ndev/branded-builtins`](https://github.com/all1ndev/branded-builtins#readme) built in.**

Each package replaces one of TypeScript's `@typescript/lib-*` packages: it holds copies of the lib files where an ES, DOM or web brand lands, with the types rewritten in place. With `libReplacement` on, TypeScript loads them instead of its own files, and its own copy of every file a package doesn't hold:

```ts
Date.now(); // EpochMilliseconds
JSON.stringify(value); // Json
new URL(href).toString(); // AbsoluteUrl, with the DOM lib
```

Each version is the TypeScript release with the same version number, changed only where a brand lands.

## Packages

Install the packages for every lib your `lib` setting loads, each in place of the `@typescript/lib-*` package with the same suffix:

| Your `lib` loads           | Packages                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `es2024` (and every `lib`) | `@all1ndev/branded-lib-es5`, `@all1ndev/branded-lib-es2015`, `@all1ndev/branded-lib-es2016`, `@all1ndev/branded-lib-es2017`, `@all1ndev/branded-lib-es2018`, `@all1ndev/branded-lib-es2020`, `@all1ndev/branded-lib-es2021`, `@all1ndev/branded-lib-es2022`, `@all1ndev/branded-lib-es2023`, `@all1ndev/branded-lib-es2024` |
| `es2025`                   | also `@all1ndev/branded-lib-es2025`                                                                                                                                                                                                                                                                                         |
| `es2026`                   | also `@all1ndev/branded-lib-es2025`, `@all1ndev/branded-lib-es2026`                                                                                                                                                                                                                                                         |
| `esnext`                   | also `@all1ndev/branded-lib-es2025`, `@all1ndev/branded-lib-es2026`, `@all1ndev/branded-lib-esnext`                                                                                                                                                                                                                         |
| `dom`                      | also `@all1ndev/branded-lib-dom`                                                                                                                                                                                                                                                                                            |

A lib whose package you leave out keeps its plain types.

## Install

Install each package as an npm alias, at the version of your TypeScript, next to `@all1ndev/branded-builtins`. For `lib: ["es2024", "dom"]`:

```json
{
	"devDependencies": {
		"@all1ndev/branded-builtins": "^0.7.0",
		"@typescript/lib-es5": "npm:@all1ndev/branded-lib-es5@7.1.1-rc",
		"@typescript/lib-es2015": "npm:@all1ndev/branded-lib-es2015@7.1.1-rc",
		"@typescript/lib-es2016": "npm:@all1ndev/branded-lib-es2016@7.1.1-rc",
		"@typescript/lib-es2017": "npm:@all1ndev/branded-lib-es2017@7.1.1-rc",
		"@typescript/lib-es2018": "npm:@all1ndev/branded-lib-es2018@7.1.1-rc",
		"@typescript/lib-es2020": "npm:@all1ndev/branded-lib-es2020@7.1.1-rc",
		"@typescript/lib-es2021": "npm:@all1ndev/branded-lib-es2021@7.1.1-rc",
		"@typescript/lib-es2022": "npm:@all1ndev/branded-lib-es2022@7.1.1-rc",
		"@typescript/lib-es2023": "npm:@all1ndev/branded-lib-es2023@7.1.1-rc",
		"@typescript/lib-es2024": "npm:@all1ndev/branded-lib-es2024@7.1.1-rc",
		"@typescript/lib-dom": "npm:@all1ndev/branded-lib-dom@7.1.1-rc"
	}
}
```

Turn on `libReplacement`, and leave the ES and DOM entries of `@all1ndev/branded-builtins` out of `types`: they would brand the same APIs a second time.

```json
{
	"compilerOptions": {
		"lib": ["es2024", "dom"],
		"libReplacement": true
	}
}
```

TypeScript looks for the packages in the `node_modules` next to your `tsconfig.json`. With Node.js, add [`@all1ndev/branded-types-node`](https://github.com/all1ndev/branded-builtins/tree/main/packages/branded-types-node#readme) as usual. Requires TypeScript 7.1.

## Compared with the entries

The packages brand the same APIs as the ES and DOM entries. Written in place, a branded overload replaces the original with the same parameters instead of joining it, so:

- An overloaded method reflected through its last overload keeps the brand: `"".search.call(text, /x/)` is a `SafeInteger`, where the entries need a restated original with `this: never` that rejects the call.
- Hovers and errors list each overload once.

Properties stay as upstream declares them: the ES and DOM tables brand none yet.

## Caveats

- **One TypeScript minor per version.** Lib files change between minors, so each version peers on the TypeScript minor it was copied from. Update the aliases with TypeScript.
- **One alias per lib.** TypeScript looks up one package per lib name, so there's no single package to install.

## License

Apache-2.0, like TypeScript, whose lib files, license and notice each package keeps.
