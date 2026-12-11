#!/bin/sh
# Type-checks every test project.
set -e
projects="
test
test/tsconfig.node24.json
test/tsconfig.node22.json
test/node-dom
test/node-dom/tsconfig.node24.json
test/node-dom/tsconfig.node22.json
test/node-dom/tsconfig.no-dom-entry.json
test/ts-reset
test/dom
test/es2024
test/esnext
test/root
test/declaration
"
echo "typescript $(node node_modules/typescript/bin/tsc -v)"
for project in $projects; do
	node node_modules/typescript/bin/tsc -p "$project"
done
node test/runtime.mjs
node test/overloads.mjs
node scripts/generate.mjs --verify
