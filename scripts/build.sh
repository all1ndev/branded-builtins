#!/bin/sh
# Builds dist/ with TypeScript 7. Each node entry is compiled against its own @types/node.
set -e
tsc() { node node_modules/typescript/bin/tsc "$@"; }
rm -rf dist
for project in src/esnext src/dom src/node; do
	tsc -p "$project"
done
# The @types/node copy in packages/node, published as its own package.
node scripts/generate.mjs types-node
