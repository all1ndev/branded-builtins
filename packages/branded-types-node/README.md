# @all1ndev/branded-types-node

**`@types/node` with the brands of [`@all1ndev/branded-builtins`](https://github.com/all1ndev/branded-builtins#readme) built in.**

This package is a copy of `@types/node` with every Node brand written in place, on functions, methods and properties:

```ts
import fs from "node:fs";
import path from "node:path";

path.resolve("a.txt"); // AbsolutePath
fs.statSync("a.txt").size; // Bytes, on the Stats type itself
import.meta.dirname; // AbsolutePath
performance.timeOrigin; // EpochMilliseconds
```

Each version is the `@types/node` release with the same version number, changed only where a brand lands.

## Install

Install it in place of `@types/node`, as an npm alias, next to `@all1ndev/branded-builtins`. Add an override so that dependencies get the same copy:

```json
{
	"devDependencies": {
		"@all1ndev/branded-builtins": "^0.6.0",
		"@types/node": "npm:@all1ndev/branded-types-node@26.6.0"
	},
	"overrides": {
		"@types/node": "npm:@all1ndev/branded-types-node@26.6.0"
	}
}
```

`"types": ["node"]` now loads this copy. For the ES and DOM brands, install the [lib copies](https://github.com/all1ndev/branded-builtins/tree/main/packages/branded-lib-es5#readme) too and turn on `libReplacement`:

```json
{
	"compilerOptions": {
		"lib": ["es2024"],
		"types": ["node"],
		"libReplacement": true
	}
}
```

Requires TypeScript 7.1 or later, and `@types/node` 26 or later.

## Branded functions and methods

Everything [API.md](https://github.com/all1ndev/branded-builtins/blob/main/packages/branded-builtins/API.md#nodejs-all1ndevbranded-types-node) lists for Node.js. Written in place, a branded overload replaces the original with the same parameters instead of being added next to it.

## Branded properties

| Property                                                                | Type                   |
| ----------------------------------------------------------------------- | ---------------------- |
| `Stats#size`, `Stats#blksize`, `StatsFs#bsize`, `StatsFs#frsize`        | `Bytes`                |
| `Stats#mode`                                                            | `FileMode`             |
| `Stats#uid`, `Stats#gid`                                                | `Uid`, `Gid`           |
| `Stats#atimeMs`, `#mtimeMs`, `#ctimeMs`, `#birthtimeMs`                 | `EpochMilliseconds`    |
| `import.meta.dirname`, `import.meta.filename`                           | `AbsolutePath`         |
| `performance.timeOrigin`                                                | `EpochMilliseconds`    |
| `PerformanceEntry#duration`, `EventLoopUtilization#idle`, `#active`     | `Milliseconds`         |
| `AddressInfo#address`, `AddressInfo#port`                               | `IPv4 \| IPv6`, `Port` |
| `SoaRecord#refresh`, `#retry`, `#expire`, `#minttl`                     | `Seconds`              |
| `PeerCertificate#fingerprint`, `#fingerprint256`, `#fingerprint512`     | `ColonHexFingerprint`  |
| `StatementResultingChanges#changes`, `#lastInsertRowid` (`node:sqlite`) | `Integer \| bigint`    |
| `CallSiteObject#lineNumber`, `#columnNumber` (`util.getCallSites()`)    | `OneBased`             |

`BigIntStats` and `BigIntStatsFs` stay unbranded.

## Caveats

- **Code that builds these objects needs branded values.** A hand-made `Stats`, such as memfs's or a test fake, no longer type-checks with a plain `number` for `size`. Cast the values, or build the object from a real one.
- **One copy per program.** A dependency that pins another `@types/node` major gets its own nested copy, and two copies in one program clash. The override above forces one.
- **No TypeScript 5.x support.** Upstream's `ts5.6` and `ts5.7` folders are left out.

## License

MIT, like `@types/node`, whose license this package keeps.
