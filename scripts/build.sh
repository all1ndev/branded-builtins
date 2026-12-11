#!/bin/sh
# Builds packages/branded-builtins/dist with TypeScript 7, then the @types/node copy.
set -e
tsc() { node node_modules/typescript/bin/tsc "$@"; }
rm -rf packages/branded-builtins/dist
for project in packages/branded-builtins/src/esnext packages/branded-builtins/src/dom packages/branded-builtins/src/node; do
	tsc -p "$project"
done
# The @types/node copy in packages/branded-types-node, published as its own package.
node scripts/generate.mjs types-node
