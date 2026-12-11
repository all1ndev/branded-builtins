# Contributing

```sh
npm install
npm test           # builds both packages, type-checks every test project, runs runtime checks
npm run generate   # regenerates the augmentation files, the @types/node copy and the lib copies from brands/, and type-checks them
```

## Layout

The root is a private npm workspace with the tables, the generator and the tests. It installs `packages/branded-builtins` as `@all1ndev/branded-builtins`, `packages/branded-types-node` as its own `@types/node` and each lib copy as its own `@typescript/lib-*`, the way a user's project installs them.

| Path                                           | What                                                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/branded-builtins/`                   | `@all1ndev/branded-builtins`: the brand types and the ES and DOM entries                                    |
| `packages/branded-builtins/src/index.ts`       | The brand types (root entry)                                                                                |
| `…/src/es2024`, `…/src/es2025`, `…/src/esnext` | ES lib augmentations (generated); each loads the one below                                                  |
| `…/src/dom/index.ts`                           | DOM-only augmentations (generated)                                                                          |
| `…/src/shared/web.ts`                          | Web APIs both the DOM lib and @types/node declare (generated); loaded by dom                                |
| `…/src/node/types.ts`                          | Helper types the `@types/node` copy imports (`./node/types`)                                                |
| `packages/branded-types-node/`                 | `@all1ndev/branded-types-node`: `@types/node` 26 with every node and web brand in place (generated)         |
| `packages/branded-lib-<lib>/`                  | `@all1ndev/branded-lib-<lib>`: TypeScript's lib files with every ES, DOM and web brand in place (generated) |
| `brands/`                                      | Brand tables: where each brand lands. `scripts/generate.mjs` turns them into both packages                  |
| `test/`                                        | Type-level tests (`satisfies`, `@ts-expect-error`), `runtime.mjs` and `overloads.mjs`                       |

Each folder has its own `tsconfig.json`, so editors check it against the right `lib` and `@types/node`.

## Brand tables

Every `declare global` augmentation in `packages/branded-builtins/src/`, the `@types/node` copy in `packages/branded-types-node` and the lib copies in `packages/branded-lib-*` are generated: edit the table in `brands/`, never the generated file, and run `npm run generate`. `npm test` fails when a committed generated file is out of date, and rebuilds the copy.

Each key names an API as code reaches it:

| Key                                                      | Brands                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| `encodeURI`, `fs.readFileSync`, `Intl.supportedValuesOf` | a global, module or namespace function                      |
| `Math.floor`, `Intl.DateTimeFormat.supportedLocalesOf`   | a method of the interface a value is typed as               |
| `Array#includes`, `crypto.Hash#digest`                   | a method of the interface or class named before `#`         |
| `fs.statSync`, `globalThis.process.hrtime`               | the call signatures of a constant's or property's interface |

A key starts at the module with that name (`fs` finds `"fs"` or `"node:fs"`), else at the global; `globalThis.` skips modules, for a global like `process` that is also a module.

An entry lists its branded `signatures` as they'd follow the API's name, or `returns` to copy every original overload with a returned type swapped for its branded alias. A key naming an interface or class (`fs.Stats`, `ImportMeta`) can instead list `properties`, each with its branded type; only the copies can use them. A `"// text"` line among the signatures becomes a comment above the next one, and `comment` goes above the group (above its interface or namespace when the entry is the first one there); the copy leaves both out. A key can hold several entries with different `only` lists when versions need different text.

### The augmentation entries

`brands/es2024.mts` and up, `dom.mts` and `web.mts` become files in `packages/branded-builtins/src/`. For every entry, the generator:

- finds the original declarations in that target's lib, and fails with the entry's name when the API is missing, so a table never creates a method upstream doesn't have,
- restates the original's last signature after the branded ones when their parameters differ, with `this: never` when the original has other overloads. TypeScript reads the last overload when a function is passed as a value or reflected with `ReturnType`, and `this: never` keeps calls off the copy. `test/overloads.mjs` checks the result,
- imports every name the signatures use, as upstream's declaration sees it, and writes types upstream keeps private inline.

### The `@types/node` copy

`brands/node.mts` and `brands/web.mts` are written into a copy of `@types/node` 26 in `packages/branded-types-node`, published as `@all1ndev/branded-types-node`. Only its README and `package.json` are committed; the workspace needs the `package.json` to install it as `@types/node`.

- `properties`: a declared property gets its type replaced; an inherited one (`Stats#size` comes from `StatsBase<T>`) is redeclared in the type's own interface. Brand only types that APIs return: code that builds these objects needs branded values.
- `returns`: each matching overload gets its types swapped where it is, so calls pick the same overload as upstream.
- `signatures`: the branded overloads go before the first original and replace originals with the same parameters. When that drops upstream's last signature, the matching branded one is repeated last. A kept first original gets a copy of upstream's doc comment.
- A method the key's type inherits (the global `URL#toString` from `Object`, the global `TextDecoder#decode` from util's) is added to that type, as an augmentation adds it. The DOM lib declares some of these types too, and its plain members must still match their base.
- Brands and helper types are written as `import("@all1ndev/branded-builtins")` and `import("@all1ndev/branded-builtins/node/types")`, and a prelude alias as its type, with its type arguments in place. Any other name means what it means where upstream declares the API, or the generator fails with the entry's name. `--check` type-checks the copy and fails when a property brand doesn't narrow the original type.

### The lib copies

`brands/es2024.mts` and up, `dom.mts` and `web.mts` are also written, the same way, into copies of the installed TypeScript's lib files, published as `@all1ndev/branded-lib-<lib>` and installed by users as npm aliases of `@typescript/lib-<lib>`. With `libReplacement` on, TypeScript loads `lib.es2016.array.include.d.ts` from `@typescript/lib-es2016/array-include` and `lib.dom.d.ts` from `@typescript/lib-dom`, and its own file when no package has it, so each package in `packages/branded-lib-<lib>` holds only the files a brand edits, plus TypeScript's license and notice and a copy of `scripts/branded-lib-README.md`. Each package's `package.json` and README are committed; edit the README in `scripts/`.

- An entry's `only` list names `lib` for these copies.
- A brand that lands in a lib with no package yet creates one: add it to the table in `scripts/branded-lib-README.md` and to the root `devDependencies` as `"@typescript/lib-<lib>": "file:packages/branded-lib-<lib>"`, then `npm install`. `npm test` fails until both list it, and `--check` fails while TypeScript doesn't load it.
- `test/lib` runs the es2024, esnext, dom and node-dom tests against the copies with `libReplacement` on and no entries, and `test/lib/index.mts` checks what only the copies do.

## Adding a brand

1. Add the brand type to `packages/branded-builtins/src/index.ts`.
2. Add an entry to the table of every entry that has the API (`brands/es2024.mts` and up, `dom.mts`, `web.mts` or `node.mts`) and run `npm run generate`.
3. Add a `satisfies` line to the tests, and a `@ts-expect-error` line for the plain case that must stay unbranded.
4. If the brand claims a runtime fact (a path is absolute, a value is in kilobytes), check it in `test/runtime.mjs`.
5. List it in `packages/branded-builtins/API.md`.

## Adding a Node version

The copy covers one `@types/node` major. To move it to a new one:

1. `npm i -D @typesNN/node@npm:@types/node@NN`, and point the `types-node` target in `scripts/generate.mjs` (its `from` and `only`), `packages/branded-builtins/src/node/tsconfig.json` and `test/root/tsconfig.json` at it.
2. Run `npm run generate`. An entry the new version changed or removed fails with its name: give it an `only` list, or a second entry for the new version.
3. Add tests for the new APIs, and `@ts-expect-error` lines for any API the new version removed.
4. Update the `@types/node` peer range in `packages/branded-builtins/package.json`.

## Publishing

Bump the version in the package's `package.json`, then publish from the root:

- `npm publish -w packages/branded-builtins`. Its `prepack` runs the root build.
- `npm publish packages/branded-types-node`, after `npm test`. The copy is built from the installed `@types26/node`, its version is the `@types/node` version it copies, and it peers on the current version of `@all1ndev/branded-builtins`, so publish that first when both change. For a new `@types/node` release, update `@types26/node` and run `npm run generate`, which also updates the copy's committed `package.json`.
- Each `npm publish packages/branded-lib-<lib>`, after `npm test`. A lib copy's version is the TypeScript version it copies, and it peers on that TypeScript minor and the current version of `@all1ndev/branded-builtins`. For a new TypeScript release, update `typescript` and run `npm run generate`, which updates every committed `package.json`.
