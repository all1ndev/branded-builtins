# Contributing

```sh
npm install
npm test           # builds dist/, type-checks every test project, runs runtime checks
npm run generate   # regenerates the augmentation files from brands/ and type-checks them
```

## Layout

| Path                                     | What                                                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/index.ts`                           | The brand types (root entry)                                                              |
| `brands/`                                | Brand tables: where each brand lands. `scripts/generate.mjs` turns them into `src/` files |
| `src/es2024`, `src/es2025`, `src/esnext` | ES lib augmentations (generated); each loads the one below                                |
| `src/dom/index.ts`                       | DOM-only augmentations (generated)                                                        |
| `src/shared/web.ts`                      | Web APIs both the DOM lib and @types/node declare (generated); loaded by dom and node     |
| `src/nodeNN/augmentations.ts`            | Everything one `@types/node` major gets (generated from `brands/node.mts`)                |
| `src/nodeNN/index.ts`                    | One entry per `@types/node` major; loads its augmentations                                |
| `src/node/types.ts`                      | Helper types for the node entries                                                         |
| `test/`                                  | Type-level tests (`satisfies`, `@ts-expect-error`), `runtime.mjs` and `overloads.mjs`     |

Each folder has its own `tsconfig.json`, so editors check it against the right `lib` and `@types/node`.

## Brand tables

Every `declare global` and `declare module` augmentation in `src/` is generated: edit the table in `brands/`, never the generated file, and run `npm run generate`. `npm test` fails when a generated file is out of date.

Each key names an API as code reaches it:

| Key                                                      | Brands                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| `encodeURI`, `fs.readFileSync`, `Intl.supportedValuesOf` | a global, module or namespace function                      |
| `Math.floor`, `Intl.DateTimeFormat.supportedLocalesOf`   | a method of the interface a value is typed as               |
| `Array#includes`, `crypto.Hash#digest`                   | a method of the interface or class named before `#`         |
| `fs.statSync`, `globalThis.process.hrtime`               | the call signatures of a constant's or property's interface |

A key starts at the module with that name (`fs` finds `"fs"` or `"node:fs"`), else at the global; `globalThis.` skips modules, for a global like `process` that is also a module.

An entry lists its branded `signatures` as they'd follow the API's name, or `returns` to copy every original overload with a returned type swapped for its branded alias. A `"// text"` line among the signatures becomes a comment above the next one, and `comment` goes above the group (above its interface or namespace when the entry is the first one there). A key can hold several entries with different `only` lists when versions need different text.

For every entry and target, the generator:

- finds the original declarations in that target's lib or `@types/node`, and fails with the entry's name when the API is missing, so a table never creates a method upstream doesn't have,
- writes the overloads in the module that declares the API (`"fs"` in 22 and 24, `"node:fs"` in 26), since augmenting a module that re-exports it would shadow the original overloads,
- restates the original's last signature after the branded ones when their parameters differ, with `this: never` when the original has other overloads. TypeScript reads the last overload when a function is passed as a value or reflected with `ReturnType`, and `this: never` keeps calls off the copy. `test/overloads.mjs` checks the result,
- imports every name the signatures use, as upstream's declaration sees it, and writes types upstream keeps private inline.

## Adding a brand

1. Add the brand type to `src/index.ts`.
2. Add an entry to the table of every entry that has the API (`brands/es2024.mts` and up, `dom.mts`, `web.mts` or `node.mts`) and run `npm run generate`.
3. Add a `satisfies` line to the tests, and a `@ts-expect-error` line for the plain case that must stay unbranded.
4. If the brand claims a runtime fact (a path is absolute, a value is in kilobytes), check it in `test/runtime.mjs`.
5. List it in `API.md`.

## Adding a Node version

1. `npm i -D @typesNN/node@npm:@types/node@NN`
2. Create `src/nodeNN/index.ts` like the other entries, and `src/nodeNN/tsconfig.json` with `typeRoots` pointing at `@typesNN`. Add the project to `scripts/build.sh`.
3. Add the target to `scripts/generate.mjs` (and to the `web` target's configs) and run `npm run generate`. An entry the new version changed or removed fails with its name: give it an `only` list, or a second entry for the new version.
4. Add test projects for it to `scripts/test.sh`, and `@ts-expect-error` lines for any API the new version removed.
5. Add the export to `package.json`, widen the `@types/node` peer range, and add the version to the CI matrix.
