#!/bin/sh
# Builds packages/builtins/dist with TypeScript 7, then the @types/node and lib copies.
set -e
tsc() { node node_modules/typescript/bin/tsc "$@"; }
rm -rf packages/builtins/dist
tsc -p packages/builtins/src
# The @types/node copy in packages/node and the lib copies in packages/lib-*,
# published as their own packages.
node scripts/generate.mjs types-node lib
