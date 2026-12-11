#!/bin/sh
# Type-checks every test project.
set -e
projects="
test
test/node-dom
test/node-dom/tsconfig.no-dom-entry.json
test/ts-reset
test/dom
test/es2024
test/esnext
test/root
test/declaration
test/lib/es2024
test/lib/esnext
test/lib/dom
test/lib/node-dom
"
echo "typescript $(node node_modules/typescript/bin/tsc -v)"
for project in $projects; do
	node node_modules/typescript/bin/tsc -p "$project"
done
node test/runtime.mjs
node test/overloads.mjs
node scripts/generate.mjs --verify
