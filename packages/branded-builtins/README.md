# branded-builtins

**Nominal types for the built-in APIs you already use.**

[![npm](https://img.shields.io/npm/v/@all1ndev/branded-builtins)](https://www.npmjs.com/package/@all1ndev/branded-builtins)
[![test](https://github.com/all1ndev/branded-builtins/actions/workflows/test.yml/badge.svg)](https://github.com/all1ndev/branded-builtins/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/@all1ndev/branded-builtins)](LICENSE)

To TypeScript, `path.resolve()`, `Date.now()` and `performance.now()` return a plain `string` or `number`, so nothing stops you from mixing them up. This package makes JavaScript, DOM and Node.js built-ins return **branded types** instead, so those mix-ups become compile errors. It ships no runtime code.

```ts
import path from "node:path";
import type { AbsolutePath, EpochMilliseconds } from "@all1ndev/branded-builtins";

function readPost(file: AbsolutePath) {}

readPost(path.resolve("posts/a.md")); // ✅
readPost(path.join(process.cwd(), "posts/a.md")); // ✅ join keeps the brand of an absolute base
readPost("posts/a.md"); // ❌ string is not an AbsolutePath

function isExpired(at: EpochMilliseconds) {}

isExpired(Date.now()); // ✅
isExpired(performance.now()); // ❌ PerformanceTimestamp is a different clock
```

In the spirit of [`@total-typescript/ts-reset`](https://github.com/total-typescript/ts-reset), and it works alongside it.

## Install

This package holds the brand types. The brands themselves come with copies of the declarations you already load, each installed as an npm alias in place of the original:

- [`@all1ndev/branded-lib-*`](../branded-lib-es5/README.md) for JavaScript and the DOM: TypeScript's lib files with the brands written in, one package per lib, at the version of your TypeScript.
- [`@all1ndev/branded-types-node`](../branded-types-node/README.md) for Node.js: `@types/node` 26 with the brands written in. Override it so that dependencies get the same copy.

For `lib: ["es2024", "dom"]` and Node.js:

```json
{
	"devDependencies": {
		"@all1ndev/branded-builtins": "^0.6.0",
		"@types/node": "npm:@all1ndev/branded-types-node@26.6.0",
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
	},
	"overrides": {
		"@types/node": "npm:@all1ndev/branded-types-node@26.6.0"
	}
}
```

The [lib copies' README](../branded-lib-es5/README.md#packages) lists the packages for each `lib`. A library whose published declaration files infer branded types imports them from this package, so it needs it in `dependencies` instead.

## Setup

Turn on `libReplacement`, so that TypeScript loads the lib copies from `node_modules`. Nothing from this package goes in `tsconfig.json`:

```json
{
	"compilerOptions": {
		"lib": ["es2024", "dom"],
		"types": ["node"],
		"libReplacement": true
	}
}
```

Every `lib` from `es2024` up is supported; older ones are not.

## Brands

|                    | Brands                                                                                                     | From, for example                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 📁 Paths and files | `AbsolutePath`, `FileDescriptor`, `FileMode`                                                               | `path.resolve()`, `process.cwd()`, `fs.openSync()`                            |
| ⏱️ Time            | `EpochMilliseconds`, `PerformanceTimestamp`, `Milliseconds`, `Seconds`, `Minutes`, `Hours`                 | `Date.now()`, `performance.now()`, `fs.statSync().mtimeMs`                    |
| 📦 Sizes           | `Bytes`, `Kilobytes`                                                                                       | `fs.statSync().size`, `Buffer.byteLength()`, `process.resourceUsage().maxRSS` |
| 🔢 Numbers         | `Finite`, `Integer`, `SafeInteger`, `Uint32`, `ZeroBased`, `OneBased`                                      | `Number.isSafeInteger()`, `array.indexOf()`, `util.getCallSites()`            |
| 🔤 Encodings       | `Hex`, `Base64`, `Json`, `EncodedUriComponent`, `AbsoluteUrl`, `DataUrl`, `IsoUtcString`, `IsoDate`, `Pem` | `hash.digest("hex")`, `JSON.stringify()`, `date.toISOString()`                |
| 🪪 Identity        | `UUID`, `Uid`, `Gid`, `AsyncId`, `TimerId`                                                                 | `crypto.randomUUID()`, `os.userInfo().uid`, `window.setTimeout()`             |
| 🌍 Locales         | `LanguageTag`, `TimeZoneId`, `CurrencyCode`                                                                | `Intl.getCanonicalLocales()`, `Temporal.Now.timeZoneId()`                     |
| 🌐 Network         | `IPv4`, `IPv6`, `Port`, `Cidr`, `MacAddress`, `HeaderName`                                                 | `net.isIPv4()`, `dns.promises.resolve4()`, `server.address().port`            |

See **[API.md](API.md)** for every branded API.

## How it works

The brands are written into copies of the declarations TypeScript already loads: its lib files for the ES and DOM brands, and `@types/node` for the Node ones. A branded overload goes before the originals, so calls try it first (see [Caveats](#caveats) for one exception), and replaces the original with the same parameters. Every other original signature stays, so plain arguments still type-check. In the `@types/node` copy, properties such as `fs.Stats#size` and `import.meta.dirname` are branded too.

Brands are erased at compile time.

## Caveats

- **New brands can break inference.** `let p = path.resolve(x); p = "other"` stops compiling, because `p` is now an `AbsolutePath`.
- **Arithmetic drops brands.** `performance.now() - start` is a plain `number`.
- **Brands mark the unit, not validity.** `Date.parse("nope")` is still an `EpochMilliseconds` (`NaN`).
- **An original overload with a literal parameter wins.** TypeScript tries overloads whose parameters are literal types first, in declaration order, so the DOM's `crypto.subtle.exportKey("jwk")` stays plain. In Node, `dns.promises.resolve(host, "SOA")` and `tlsSocket.getPeerCertificate()` stay plain too; their siblings `resolveSoa()` and `getCertificate()` are branded.
- **Values from the host's configuration are only as valid as that configuration.** Node doesn't check `HOME`, `TMPDIR` or `NODE_PATH`, so `os.homedir()`, `os.tmpdir()` and `require.resolve.paths()` can be relative when they are. A default `resolvedOptions().timeZone` or `.locale`, and `Temporal.Now.timeZoneId()`, follow `TZ` and `LANG`: an unset or invalid `TZ` gives `Etc/Unknown`, which `Intl` and Temporal reject, or `undefined`.
- **`AbsolutePath` is absolute in the path flavor that made it.** `path.win32` on POSIX, or `path.posix` on Windows, gives paths the host's `path.isAbsolute()` rejects.
- **Replacing a branded method takes the brand.** A stub, override or polyfill must return the branded type, `Date.now = () => 1234 as EpochMilliseconds`, and so must a mock typed from the method: `vi.spyOn(Date, "now").mockReturnValue(0 as EpochMilliseconds)`.
- **Type predicates narrow through `every()` and `filter()`.** After `ids.every(Number.isInteger)`, `ids` is an `Integer[]` and won't take a plain number. An assertion such as `http.validateHeaderName()` must be called through a name with an explicit type, as TypeScript requires for every assertion function.
- **Properties are branded only in Node.** In the DOM and the ES lib, fields are branded only on objects an API returns. The `@types/node` copy brands [some properties](../branded-types-node/README.md#branded-properties) on the types themselves, so code that builds those objects, such as a fake `fs.Stats`, needs branded values.
- **One TypeScript minor per lib copy.** Lib files change between TypeScript minors, so update the `@all1ndev/branded-lib-*` aliases with TypeScript.
- **One `@types/node` per program.** A dependency that pins another `@types/node` gets its own copy unless the override above replaces it, and two copies in one program clash.

## Compatibility

- TypeScript 7.1 or later (7.1.1-rc and up).
- Node.js types through `@all1ndev/branded-types-node`, a copy of `@types/node` 26.6.0 or later.
- ES and DOM types through `@all1ndev/branded-lib-*`, copies of the lib files of the TypeScript minor they're versioned after, for a `lib` of `es2024` or later.
- Both `fs` and `node:fs` style imports, in ES modules and CommonJS.

## Versioning

New brands ship in minor releases. Stricter types are the point of this package, so code that relied on a plain type may need an annotation after an upgrade (see [Caveats](#caveats)). Renaming or removing an exported brand type is a major release.

## Further reading

- [Branded types in TypeScript](https://all1n.dev/posts/2026-09-25-typescript-branded-types/)
- [When to use branded types, and when not to](https://all1n.dev/posts/2026-09-25-branded-types-good-bad-use-cases/)
- [Overloading on a branded type](https://all1n.dev/posts/2026-09-25-overloading-on-a-branded-type/)

## License

[MIT](LICENSE)
