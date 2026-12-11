#!/bin/sh
# Builds packages/branded-builtins/dist with TypeScript 7, then the @types/node and lib copies.
set -e
tsc() { node node_modules/typescript/bin/tsc "$@"; }
rm -rf packages/branded-builtins/dist
# The node helpers import the brand types, so this emits both.
tsc -p packages/branded-builtins/src/node
# The @types/node copy in packages/branded-types-node and the lib copies in packages/branded-lib-*,
# published as their own packages.
node scripts/generate.mjs types-node lib
