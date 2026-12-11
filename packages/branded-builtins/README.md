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

```sh
npm i -D @all1ndev/branded-builtins
```

For Node.js, also install [`@all1ndev/branded-types-node`](../branded-types-node/README.md) in place of `@types/node`: a copy of `@types/node` 26 with the brands written in. Point `@types/node` at it, and override it so that dependencies get the same copy:

```json
{
	"devDependencies": {
		"@all1ndev/branded-builtins": "^0.7.0",
		"@types/node": "npm:@all1ndev/branded-types-node@26.6.0"
	},
	"overrides": {
		"@types/node": "npm:@all1ndev/branded-types-node@26.6.0"
	}
}
```

A library whose published declaration files infer branded types imports them from this package, so it needs it in `dependencies` instead.

## Setup

Add the ES entry matching your `lib` to `tsconfig.json`, and `/dom` if you use the DOM lib. With the copy installed, `node` loads the Node brands:

```json
{
	"compilerOptions": {
		"lib": ["es2024"],
		"types": ["node", "@all1ndev/branded-builtins/es2024"]
	}
}
```

| Entry                           | Use when                  |
| ------------------------------- | ------------------------- |
| `/es2024`, `/es2025`, `/esnext` | Your ES `lib`, see below. |
| `/dom`                          | You use `lib: ["dom"]`.   |

A Node project that also loads the DOM lib should add `/dom` too, since `performance` and `crypto` then take DOM types. Keep `node` before the entries, as above: an overload declared later wins, so `node` after `/dom` would override its `btoa()` and `atob()`. The root entry only exports the brand types and changes nothing on its own.

Pick the ES entry for your `lib`, or for your `target` when `lib` isn't set:

| Your `lib`          | ES entry      |
| ------------------- | ------------- |
| `es2024`            | `/es2024`     |
| `es2025`            | `/es2025`     |
| `esnext`            | `/esnext`     |
| Older than `es2024` | Not supported |

Each entry includes the ones below it. Never pick an entry above your `lib`: it can declare methods your runtime lacks.

### Instead of the entries: the lib copies

On TypeScript 7.1, you can install [`@all1ndev/branded-lib-*`](../branded-lib-es5/README.md) instead of the ES and DOM entries: copies of TypeScript's lib files with the same brands written in place, which TypeScript loads with `libReplacement`. They need one npm alias per lib and an update with every TypeScript minor, and in return a branded overload replaces its original instead of joining it.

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

The ES and DOM entries add overloads to TypeScript's lib through declaration merging. The added overloads take priority over the originals (see [Caveats](#caveats) for one exception), and every original signature stays, so plain arguments still type-check.

Declaration merging can't change a property's type, so the Node brands ship as a copy of `@types/node` with the types rewritten in place instead, and the [lib copies](../branded-lib-es5/README.md) do the same for the ES and DOM brands. A branded overload replaces the original with the same parameters, and properties such as `fs.Stats#size` and `import.meta.dirname` are branded too.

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
- **Properties are branded only in Node.** In the DOM and the ES lib, declaration merging can't change a property's type, so fields are branded only on objects an API returns. The `@types/node` copy brands [some properties](../branded-types-node/README.md#branded-properties) on the types themselves, so code that builds those objects, such as a fake `fs.Stats`, needs branded values.
- **One `@types/node` per program.** A dependency that pins another `@types/node` gets its own copy unless the override above replaces it, and two copies in one program clash.

## Compatibility

- TypeScript 7.1 or later (7.1.1-rc and up).
- Node.js types through `@all1ndev/branded-types-node`, a copy of `@types/node` 26.6.0 or later.
- The lib copies, `@all1ndev/branded-lib-*`, for the TypeScript minor they copy.
- Both `fs` and `node:fs` style imports, in ES modules and CommonJS.

## Versioning

New brands ship in minor releases. Stricter types are the point of this package, so code that relied on a plain type may need an annotation after an upgrade (see [Caveats](#caveats)). Renaming or removing an exported brand type is a major release.

## Further reading

- [Branded types in TypeScript](https://all1n.dev/posts/2026-09-25-typescript-branded-types/)
- [When to use branded types, and when not to](https://all1n.dev/posts/2026-09-25-branded-types-good-bad-use-cases/)
- [Overloading on a branded type](https://all1n.dev/posts/2026-09-25-overloading-on-a-branded-type/)

## License

[MIT](LICENSE)
