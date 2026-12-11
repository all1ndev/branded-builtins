# Contributing

```sh
npm install
npm test   # builds dist/, type-checks every test project with TypeScript 7 and 5, runs runtime checks
```

## Layout

| Path                                     | What                                                                                               |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `src/index.ts`                           | The brand types (root entry)                                                                       |
| `src/es2024`, `src/es2025`, `src/esnext` | ES lib augmentations; each loads the one below                                                     |
| `src/dom/index.ts`                       | DOM-only augmentations                                                                             |
| `src/shared/web.ts`                      | Web API augmentations both the DOM lib and @types/node declare; loaded by the dom and node entries |
| `src/node/globals.ts`                    | Global overloads (`Buffer`, `process`, `btoa`) shared by every node entry                          |
| `src/node/modules.ts`                    | Module overloads for the current layout, which declares modules under `"node:fs"`: 26 and newer    |
| `src/node22-24/modules.ts`               | Module overloads for the older layout, which declares modules under bare names (`"fs"`): 22 and 24 |
| `src/node/types.ts`                      | Helper types for the node entries                                                                  |
| `src/node22`, `src/node24`, `src/node26` | One entry per `@types/node` major: the shared files it needs, plus what only that version has      |
| `brands/`                                | Brand tables that `scripts/generate.mjs` turns into augmentation files (see below)                 |
| `test/`                                  | Type-level tests (`satisfies`, `@ts-expect-error`) and `runtime.mjs`                               |

Each folder has its own `tsconfig.json`, so editors check it against the right `lib` and `@types/node`.

ES entries build on each other in a chain, because ES and web APIs are never removed. Node entries share files as a tree instead: each entry loads the shared files it needs, never another entry. A Node version can remove an API, so when one does, move that overload out of the shared file into the entries of the older versions that still have it. When two or more older versions still agree, they share that copy in a folder named after their range, like `src/node22-24`. When only one version is left using it, move its contents into that entry's folder.

## Generated files

`src/es2024/index.ts` is generated from `brands/es2024.mts`; edit the table and run `npm run generate`, which also type-checks the output. `npm test` fails when a generated file is out of date. Each key names an API as code reaches it: `Math.floor` and `Intl.DateTimeFormat.supportedLocalesOf` for a method of a value, `Array#includes` for a method of an interface, `encodeURI` for a global function and `fs.readFileSync` for a module function. An entry lists its branded `signatures`, and the generator restates the original's last signature after them when their parameters differ. It fails with the entry's name when the API is missing upstream.

The other entries are still written by hand and move into tables one by one ([#1](https://github.com/all1ndev/branded-builtins/issues/1)). `brands/node.mts` is a prototype that writes to the ignored `generated/` folder; `node scripts/generate.mjs --compare` compares its output with `src/`.

## Adding a brand

For the es2024 entry, add a table entry to `brands/es2024.mts` instead of steps 2 and 3.

1. Add the brand type to `src/index.ts`.
2. Add the overload where every version that has the API loads it. For Node, that's usually `src/node/modules.ts` (or `globals.ts`) plus `src/node22-24/modules.ts`, with the module named as each layout declares it.
3. If the overload takes narrower input than the original, restate the original's last signature after it, as for `Math.floor`: TypeScript reads the last overload when a function is passed as a value or reflected with `ReturnType`. When the original has other overloads, add `this: never` to the copy so calls skip it, as for `fs.readFileSync`. `test/overloads.mjs` fails on a group that misses this.
4. Add only APIs the entry's `lib` or `@types/node` already declares. An overload for a missing method silently creates it.
5. Add a `satisfies` line to the tests, and a `@ts-expect-error` line for the plain case that must stay unbranded.
6. If the brand claims a runtime fact (a path is absolute, a value is in kilobytes), check it in `test/runtime.mjs`.
7. List it in `API.md`.

## Adding a Node version

1. `npm i -D @typesNN/node@npm:@types/node@NN`
2. Create `src/nodeNN/index.ts` that loads `src/node/globals.ts` and `src/node/modules.ts`, plus its new APIs. The shared files always follow the newest version: if it changes or removes an API, update the shared overload and give the older entries their own copy of the old one.
3. Add `src/nodeNN/tsconfig.json` with `typeRoots` pointing at `@typesNN`, and the project to `scripts/build.sh`.
4. Add test projects for it to `scripts/test.sh`, and `@ts-expect-error` lines for any API the new version removed.
5. Add the export and its `typesVersions` entry to `package.json`, widen the `@types/node` peer range, and add the version to the CI matrix.
