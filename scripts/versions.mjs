// A copy's version, as DefinitelyTyped versions @types packages: the major and minor are upstream's,
// and the patch counts the copy's releases in that minor. It goes up whenever what the copy publishes
// changes (upstream's files, a brand, a dependency range), so a brand ships without waiting for an
// upstream release. A copy of a prerelease (TypeScript 7.1.1-rc) gets a plain version too: npm ranges
// skip prereleases, and the install snippets name a range (`@7.1`). Its description and peer range
// still name the prerelease.
//
// - upstream: the version of what the copy copies.
// - contentHash: the hash of what the copy publishes now.
// - committed: the copy's package.json as it is, with the contentHash of what its version publishes.
// - main: reads the copy's package.json on main, which merging releases, or returns undefined.
//
// An unchanged copy keeps its committed version. A changed one moves one past its version on main, so
// a branch that regenerates keeps one bump; without main, past the committed one.
export const copyVersion = ({ upstream, contentHash, committed = {}, main = () => undefined }) => {
	const [, major, minor] = upstream.match(/^(\d+)\.(\d+)\.\d+(-.+)?$/) ?? fail(`${upstream} is not a version`);
	// A version from before copies of prereleases got plain ones (7.1.2-rc) moves on.
	const plain = (version) => /^\d+\.\d+\.\d+$/.test(version ?? "");
	if (committed.contentHash === contentHash && plain(committed.version)) return committed.version;
	const base = main() ?? committed;
	const [, baseMajor, baseMinor, patch] = base.version?.match(/^(\d+)\.(\d+)\.(\d+)/) ?? [];
	if (baseMajor !== major || baseMinor !== minor) return `${major}.${minor}.0`;
	if (base.contentHash === contentHash && plain(base.version)) return base.version;
	return `${major}.${minor}.${Number(patch) + 1}`;
};

const fail = (message) => {
	throw new Error(message);
};
