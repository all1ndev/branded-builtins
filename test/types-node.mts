// Property brands, which augmentation can't add: only the @types/node copy in packages/branded-types-node has them.
import fs from "node:fs";
import net from "node:net";
import dns from "node:dns";
import tls from "node:tls";
import util from "node:util";
import { performance, type PerformanceEntry } from "node:perf_hooks";
import type { StatementResultingChanges } from "node:sqlite";
import type * as B from "@all1ndev/branded-builtins";

declare const stats: fs.Stats;
stats.size satisfies B.Bytes;
stats.blksize satisfies B.Bytes;
stats.mode satisfies B.FileMode;
stats.uid satisfies B.Uid;
stats.gid satisfies B.Gid;
stats.mtimeMs satisfies B.EpochMilliseconds;
stats.birthtimeMs satisfies B.EpochMilliseconds;
// Stats built by hand, as memfs or a test fake does, need branded values.
// @ts-expect-error
({ ...stats, size: 1 }) satisfies fs.Stats;
// BigIntStats shares StatsBase and stays unbranded.
declare const bigStats: fs.BigIntStats;
// @ts-expect-error
bigStats.size satisfies B.Bytes;

declare const statsFs: fs.StatsFs;
statsFs.bsize satisfies B.Bytes;
statsFs.frsize satisfies B.Bytes;
// @ts-expect-error
statsFs.blocks satisfies B.Bytes;

declare const address: net.AddressInfo;
address.address satisfies B.IPv4 | B.IPv6;
address.port satisfies B.Port;

import.meta.dirname satisfies B.AbsolutePath;
import.meta.filename satisfies B.AbsolutePath;
// @ts-expect-error
import.meta.url satisfies B.AbsolutePath;

performance.timeOrigin satisfies B.EpochMilliseconds;
globalThis.performance.timeOrigin satisfies B.EpochMilliseconds;
declare const entry: PerformanceEntry;
entry.duration satisfies B.Milliseconds;
// A mark's start time is whatever its caller passed.
// @ts-expect-error
entry.startTime satisfies B.PerformanceTimestamp;
performance.eventLoopUtilization().idle satisfies B.Milliseconds;

declare const soa: dns.SoaRecord;
soa.minttl satisfies B.Seconds;
// @ts-expect-error
soa.serial satisfies B.Seconds;

declare const certificate: tls.PeerCertificate;
certificate.fingerprint256 satisfies B.ColonHexFingerprint;

declare const changes: StatementResultingChanges;
changes.lastInsertRowid satisfies B.Integer | bigint;

util.getCallSites()[0]!.lineNumber satisfies B.OneBased;
