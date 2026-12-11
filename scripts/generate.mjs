// Generates augmentation files from the brand tables in brands/, one per target.
//
// For each table entry it finds the original declarations in the target's lib or @types/node,
// writes the branded overloads where upstream declares the API (the "fs" or "node:fs" module, a
// namespace, a global interface), restates the original's last signature after them (with
// `this: never` when the original has several overloads), and imports every name they use.
//
// Usage: node scripts/generate.mjs [--check] [--verify] [target...]
//   --check    type-check each generated file against its target
//   --verify   write nothing; fail when a committed generated file differs from the output (of
//              the types-node copy, only its package.json is committed)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as prettier from "prettier";
import { SyntaxKind } from "typescript/ast";
import * as is from "typescript/ast/is";
import { API, formatDiagnostics, SymbolFlags } from "typescript/sync";

const root = path.resolve(import.meta.dirname, "..");
// The package name, as the @types/node copy imports the brands.
const brandsModule = "@all1ndev/branded-builtins";
const targets = [
	{
		name: "es2024",
		table: "brands/es2024.mts",
		config: "packages/branded-builtins/src/es2024/tsconfig.json",
		out: "packages/branded-builtins/src/es2024/index.ts",
	},
	{
		name: "es2025",
		table: "brands/es2025.mts",
		config: "packages/branded-builtins/src/es2025/tsconfig.json",
		out: "packages/branded-builtins/src/es2025/index.ts",
	},
	{
		name: "dom",
		table: "brands/dom.mts",
		config: "packages/branded-builtins/src/dom/tsconfig.json",
		out: "packages/branded-builtins/src/dom/index.ts",
	},
	{
		name: "esnext",
		table: "brands/esnext.mts",
		config: "packages/branded-builtins/src/esnext/tsconfig.json",
		out: "packages/branded-builtins/src/esnext/index.ts",
	},
	{
		name: "web",
		table: "brands/web.mts",
		config: "packages/branded-builtins/src/shared/tsconfig.json",
		out: "packages/branded-builtins/src/shared/web.ts",
	},
	// A copy of @types/node with every node and web brand written in place, published as its own
	// package and installed as an npm alias of @types/node. Built, not committed.
	{
		name: "types-node",
		kind: "copy",
		tables: ["brands/node.mts", "brands/web.mts"],
		// The entries an `only` list gives this name apply.
		only: "node26",
		config: "packages/branded-builtins/src/node/tsconfig.json",
		from: "node_modules/@types26/node",
		helpers: { "packages/branded-builtins/src/node/types.ts": `${brandsModule}/node/types` },
		out: "packages/branded-types-node",
		packageName: "@all1ndev/branded-types-node",
	},
	// Copies of TypeScript's lib files with every ES, DOM and web brand written in place, one package
	// per lib that has a brand, installed as npm aliases of @typescript/lib-*. Built, not committed.
	{
		name: "lib",
		kind: "copy",
		tables: ["brands/es2024.mts", "brands/es2025.mts", "brands/esnext.mts", "brands/dom.mts", "brands/web.mts"],
		only: "lib",
		config: "packages/branded-builtins/src/dom/tsconfig.json",
		// Every lib a table brands; the copy comes from the lib folder of the installed TypeScript.
		lib: ["esnext", "dom"],
		helpers: {},
		// Each package goes in packages/branded-lib-<lib>, with a copy of this README.
		out: "packages",
		folderPrefix: "branded-lib-",
		packagePrefix: "@all1ndev/branded-lib-",
		readme: "scripts/branded-lib-README.md",
	},
];
const brandsFile = "packages/branded-builtins/src/index.ts";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const selected = args.filter((a) => !a.startsWith("--"));

class EntryError extends Error {}
const fail = (key, target, message) => {
	throw new EntryError(`${target}: ${key}: ${message}`);
};

const api = new API({ cwd: root });
// A program needs a root file to load anything, so one that only wants the lib and @types/node gets
// an empty one. It also serves as the location for looking up globals.
const empty = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "generate-")), "empty.ts");
fs.writeFileSync(empty, "");
const createProject = (rootFiles, options) => {
	const project = api
		.createSnapshot({ createPrograms: [{ rootFiles: [empty, ...rootFiles], compilerOptions: options }] })
		.getProjects()[0];
	return { program: project.program, checker: project.checker, scope: project.program.getSourceFile(empty) };
};
const declarationsOf = (symbol) => symbol.declarations.map((handle) => handle.resolve());

const parse = (text) => api.createSourceFile("x.ts", text).sourceFile;
const print = (node) => api.printer.printNode(node).replace(/\s+/g, " ");
const withoutComments = (text) => text.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, "");
// What decides whether a signature restates another: its type parameters and parameters.
const parametersKey = (signature) => {
	const decl = parse(`declare function f${withoutComments(signature)};`).statements[0];
	return [...(decl.typeParameters ?? []), ...decl.parameters].map(print).join(", ");
};

const exportedNames = (file) => {
	const source = parse(fs.readFileSync(path.join(root, file), "utf8"));
	const names = new Set();
	for (const statement of source.statements) {
		if (is.isExportDeclaration(statement) && statement.exportClause && is.isNamedExports(statement.exportClause))
			for (const element of statement.exportClause.elements) names.add(element.name.text);
		else if (statement.modifiers?.some((m) => m.kind === SyntaxKind.ExportKeyword) && statement.name)
			names.add(statement.name.text);
	}
	return names;
};

const loadConfig = (file) => api.parseConfigFile(path.join(root, file));

// Root identifiers of every type reference in a node, which are the names it needs in scope.
const referencedNames = (node) => {
	const names = [];
	const visit = (n) => {
		let name;
		if (is.isTypeReferenceNode(n)) name = n.typeName;
		else if (is.isExpressionWithTypeArguments(n)) name = n.expression;
		else if (is.isTypeQueryNode(n)) name = n.exprName;
		while (name && (is.isQualifiedName(name) || is.isPropertyAccessExpression(name)))
			name = is.isQualifiedName(name) ? name.left : name.expression;
		if (name && is.isIdentifier(name)) names.push(name);
		n.forEachChild(visit);
	};
	visit(node);
	return names;
};
// Whether an identifier names a type parameter declared around it, in text parsed on its own.
const isLocalTypeParameter = (id) => {
	for (let n = id.parent; n; n = n.parent) {
		if (n.typeParameters?.some((p) => p.name.text === id.text)) return true;
		if (is.isMappedTypeNode(n) && n.typeParameter.name.text === id.text) return true;
		if (is.isConditionalTypeNode(n)) {
			let found = false;
			const visit = (c) => {
				if (is.isInferTypeNode(c) && c.typeParameter.name.text === id.text) found = true;
				else c.forEachChild(visit);
			};
			visit(n.extendsType);
			if (found) return true;
		}
	}
	return false;
};

const isExportEquals = (namespace) =>
	is.isModuleBlock(namespace.parent) &&
	namespace.parent.statements.some(
		(s) =>
			is.isExportAssignment(s) &&
			s.isExportEquals &&
			is.isIdentifier(s.expression) &&
			s.expression.text === namespace.name.text,
	);

// Where a declaration sits: its ambient module ("fs", "node:fs") or "global", and the namespaces
// around it, outermost first.
const placeOf = (node) => {
	const namespaces = [];
	for (let n = node.parent; n; n = n.parent) {
		if (is.isModuleDeclaration(n) && is.isStringLiteral(n.name)) return { block: n.name.text, namespaces };
		// `global { }` inside a module, as @types/node declares its globals.
		if (is.isModuleDeclaration(n) && n.name.text === "global") return { block: "global", namespaces };
		// A namespace a module exports with `export =` is the module itself, as "node:path" declares it.
		if (is.isModuleDeclaration(n) && !isExportEquals(n)) namespaces.unshift(n.name.text);
	}
	return { block: "global", namespaces };
};

// getAmbientModules returns each module as declared upstream; its merged symbol also has the
// augmentations' declarations.
const ambientModule = (checker, name) => {
	const symbol = checker.getAmbientModules().find((m) => m.name === `"${name}"`);
	return symbol && checker.getMergedSymbol(symbol);
};

const isSignature = (node) =>
	is.isFunctionDeclaration(node) ||
	is.isMethodSignatureDeclaration(node) ||
	is.isMethodDeclaration(node) ||
	is.isCallSignatureDeclaration(node);

// A signature's text after its name, with type names swapped and `this: never` added on request.
const signatureText = (decl, { swap = {}, thisNever = false } = {}) => {
	const text = (node) => {
		if (!node) return "";
		const source = node.getSourceFile();
		const start = node.getStart(source);
		const edits = referencedNames(node)
			.filter((id) => Object.hasOwn(swap, id.text) && is.isTypeReferenceNode(id.parent))
			.map((id) => [id.getStart(source) - start, id.end - start, swap[id.text]])
			.sort((a, b) => b[0] - a[0]);
		let result = node.getText(source);
		for (const [from, to, replacement] of edits) result = result.slice(0, from) + replacement + result.slice(to);
		// Upstream's line breaks would keep object types expanded; prettier reflows the one-line form.
		return result.replace(/\s*\n\s*/g, " ");
	};
	const typeParameters = decl.typeParameters ? `<${decl.typeParameters.map(text).join(", ")}>` : "";
	const parameters = decl.parameters.map(text);
	if (thisNever) parameters.unshift("this: never");
	return `${typeParameters}(${parameters.join(", ")}): ${text(decl.type)}`;
};

const isUndefined = (n) =>
	n.kind === SyntaxKind.UndefinedKeyword ||
	(is.isLiteralTypeNode(n) && n.literal.kind === SyntaxKind.UndefinedKeyword);
// Whether every member of a return type is one of the swapped types or undefined.
const returnsOnly = (type, swap) => {
	const members = is.isUnionTypeNode(type) ? type.types : [type];
	const swapped = members.filter(
		(m) => is.isTypeReferenceNode(m) && is.isIdentifier(m.typeName) && Object.hasOwn(swap, m.typeName.text),
	);
	return swapped.length > 0 && members.every((m) => swapped.includes(m) || isUndefined(m));
};

// Finds where a target declares an API. A key is a path from a module or a global, through
// namespaces, values and properties:
//   "fs.readFileSync", "Intl.getCanonicalLocales", "encodeURI"   a function
//   "Math.floor", "globalThis.process.memoryUsage.rss"           a method of the interface a value is typed as
//   "fs.statSync", "globalThis.process.hrtime"                   the call signatures of a constant's or property's interface
//   "Array#includes", "crypto.Hash#digest"                       a method of the interface or class named before #
// With `type`, the key names an interface or class itself ("fs.Stats", "ImportMeta").
const locate = ({ checker, scope }, key, target, ours, { type: wantType = false } = {}) => {
	const resolve = (symbol) =>
		symbol && symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
	const pick = (declarations) => (declarations ?? []).filter((d) => ours(d.getSourceFile()));
	const isValue = (symbol) => symbol.flags & (SymbolFlags.Variable | SymbolFlags.Property);
	const isNamespace = (symbol) =>
		ambientModuleSymbols.has(symbol) ||
		(symbol.flags & (SymbolFlags.ValueModule | SymbolFlags.NamespaceModule) && !isValue(symbol));
	const isType = (symbol) => symbol.flags & (SymbolFlags.Interface | SymbolFlags.Class);
	const exportOf = (symbol, name) =>
		resolve(
			ambientModuleSymbols.has(symbol)
				? checker.getExportsOfModule(symbol).find((s) => s.name === name)
				: symbol.getExports().get(name),
		);
	const ambientModuleSymbols = new Set();
	const exportEquals = (module) => {
		for (const decl of declarationsOf(module)) {
			const assignment = decl.body?.statements?.find((s) => is.isExportAssignment(s) && s.isExportEquals);
			if (assignment) return resolve(checker.getSymbolAtLocation(assignment.expression));
		}
	};
	const global = (name, meaning) => checker.getSymbolsInScope(scope, meaning).find((s) => s.name === name);
	// The interface or class a constant or property is declared with.
	const typeOf = (symbol) => {
		const typeNode = declarationsOf(symbol).find((d) => d.type && !isSignature(d))?.type;
		if (!typeNode || !is.isTypeReferenceNode(typeNode))
			fail(key, target, `${symbol.name} has an anonymous type, which can't be augmented`);
		const type = resolve(checker.getSymbolAtLocation(typeNode.typeName));
		if (!isType(type)) fail(key, target, `${symbol.name}'s type is not an interface`);
		return type;
	};
	// A member the type declares or inherits, like the global URL's toString from the "url" module's
	// URL class in @types/node. A computed name like "[Symbol.iterator]" is found by its text.
	const memberOf = (type, name) => {
		const declared = checker.getDeclaredTypeOfSymbol(type);
		const member = name.startsWith("[")
			? checker
					.getPropertiesOfType(declared)
					.find((p) => declarationsOf(p).some((d) => d.name?.getText() === name))
			: checker.getPropertyOfType(declared, name);
		return member ?? fail(key, target, `${type.name} has no member named ${name}`);
	};
	const method = (type, name) => {
		const declarations = pick(declarationsOf(memberOf(type, name))).filter(isSignature);
		return { kind: "method", interface: type, name, declarations };
	};
	const call = (type) => {
		const declarations = pick(declarationsOf(type)).flatMap((d) => d.members.filter(is.isCallSignatureDeclaration));
		return { kind: "call", interface: type, name: type.name, declarations };
	};

	const [path, instanceMember] = key.split("#");
	const asType = wantType || instanceMember !== undefined;
	const segments = path.split(".");
	// Keys start at a module when one has the name; "globalThis." starts at the global instead, for a
	// global like `process` that is also a module.
	const fromGlobal = segments[0] === "globalThis" && segments.length > 1;
	if (fromGlobal) segments.shift();
	const first = segments.shift();
	let current = fromGlobal ? undefined : (ambientModule(checker, first) ?? ambientModule(checker, `node:${first}`));
	if (current) ambientModuleSymbols.add(current);
	else current = global(first, asType ? SymbolFlags.Type | SymbolFlags.Namespace : SymbolFlags.Value);
	if (!current) fail(key, target, `no module or global named ${first}`);

	if (asType) {
		for (const segment of segments) {
			current = exportOf(current, segment);
			if (!current) fail(key, target, `no type named ${path}`);
		}
		if (!isType(current)) fail(key, target, `${path} is not an interface or class`);
		return wantType ? { kind: "type", interface: current } : method(current, instanceMember);
	}
	let owner;
	for (const segment of segments) {
		if (isNamespace(current)) {
			owner = undefined;
			const next = exportOf(current, segment);
			// A module that exports a constant with `export =`, like "path" in @types/node 22 and 24,
			// whose members are its type's.
			const exported = !next && ambientModuleSymbols.has(current) && exportEquals(current);
			if (exported && isValue(exported)) {
				owner = typeOf(exported);
				current = memberOf(owner, segment);
			} else current = next ?? fail(key, target, `no export named ${segment}`);
		} else {
			owner = typeOf(current);
			current = memberOf(owner, segment);
		}
	}
	if (current.flags & SymbolFlags.Function && !owner)
		return {
			kind: "function",
			name: current.name,
			declarations: pick(declarationsOf(current)).filter(isSignature),
		};
	if (current.flags & SymbolFlags.Method && owner) return method(owner, current.name);
	// A module that exports an object with `export =`, like "path" in @types/node 22 (a PlatformPath).
	if (current.flags & SymbolFlags.Method) {
		const parent = declarationsOf(current)[0].parent;
		return method(resolve(checker.getSymbolAtLocation(parent.name)), current.name);
	}
	if (isValue(current)) return call(typeOf(current));
	fail(key, target, "is not a function, method or constant");
};

// A target can list several configs when one file serves several hosts, like packages/branded-builtins/src/shared/web.ts for
// the DOM lib and every @types/node. Each must produce the same file.
const generate = async (target) => {
	const configs = [target.config].flat();
	const results = [];
	for (const config of configs) {
		const name = configs.length > 1 ? `${target.name} (${config})` : target.name;
		results.push(await generateWith({ ...target, name }, config));
	}
	const differing = results.find((r) => r.text !== results[0].text);
	if (differing) {
		const [a, b] = [results[0], differing].map((r) => r.text.split("\n"));
		const line = a.findIndex((l, i) => l !== b[i]);
		throw new EntryError(
			`${target.name}: ${configs[0]} and ${differing.configFile} give different output at line ${line + 1}:\n  ${a[line]}\n  ${b[line]}`,
		);
	}
	return { ...results[0], configs: results.map((r) => r.config) };
};

const generateWith = async (target, configFile) => {
	const config = loadConfig(configFile);
	// Only the lib and @types/node, without this package's augmentations.
	const project = createProject([], config.options);
	const { checker, scope } = project;
	const globalTypes = new Set(
		checker.getSymbolsInScope(scope, SymbolFlags.Type | SymbolFlags.Namespace).map((s) => s.name),
	);
	const brands = exportedNames(brandsFile);
	const helpers = (target.helpers ?? []).map((file) => [file, exportedNames(file)]);
	const outFile = path.join(root, target.out);
	const specifier = (file) => {
		const relative = path.relative(path.dirname(outFile), path.join(root, file));
		return relative.startsWith(".") ? relative : `./${relative}`;
	};
	const imports = new Map();
	const addImport = (from, name) => (imports.get(from) ?? imports.set(from, new Set()).get(from)).add(name);
	const { default: table, header = "", prelude = "" } = await import(path.join(root, target.table));

	// Names in text this package writes: brands, helpers, the prelude's own, names upstream already
	// has in scope where the text goes, or names `upstream` finds where upstream declares the API.
	const preludeFile = parse(prelude);
	const preludeNames = new Set(preludeFile.statements.filter((s) => s.name).map((s) => s.name.text));
	const importWrittenNames = (key, node, visible, upstream) => {
		for (const id of referencedNames(node)) {
			const name = id.text;
			if (isLocalTypeParameter(id) || preludeNames.has(name)) continue;
			const sources = [brands.has(name) && brandsFile, ...helpers.filter(([, n]) => n.has(name)).map(([f]) => f)];
			const source = sources.find(Boolean);
			if (source && visible(name)) fail(key, target.name, `${name} is both a brand and an upstream name`);
			if (source) addImport(specifier(source), name);
			else if (!upstream?.(name) && !visible(name)) fail(key, target.name, `unknown name ${name}`);
		}
	};
	importWrittenNames("prelude", preludeFile, (name) => globalTypes.has(name));

	// The output as a tree: blocks ("global" or a module), namespaces and interfaces, each holding
	// its groups and children in the order the table first reaches them.
	const node = () => ({ items: [], children: new Map() });
	const blocks = new Map();
	// The first entry to open a container gets the container's comment instead of its own.
	let opened;
	const childOf = (parent, header) => {
		if (!parent.children.has(header)) {
			const child = { header, ...node() };
			parent.children.set(header, child);
			parent.items.push(child);
			opened ??= child;
		}
		return parent.children.get(header);
	};
	const written = new Map();

	for (const [key, value] of Object.entries(table)) {
		// A key can list one entry per set of targets, when versions need different text.
		const variants = [value].flat().filter((e) => !e.only || e.only.includes(target.name));
		if (variants.length > 1) fail(key, target.name, "has more than one entry for this target");
		const [entry] = variants;
		// Only the types-node copy can retype a property.
		if (!entry || "properties" in entry) continue;
		const site = locate(project, key, target.name, () => true);
		const originals = site.declarations;
		if (!originals.length) fail(key, target.name, "has no original declaration");
		const home = site.interface ? declarationsOf(site.interface)[0] : originals[0];
		const place = placeOf(home);

		// What the augmentation sees: the module's exports, the enclosing namespaces' exports, the
		// interface's type parameters and the globals.
		const moduleSymbol = place.block !== "global" && ambientModule(checker, place.block);
		const inScope = new Set(moduleSymbol ? checker.getExportsOfModule(moduleSymbol).map((s) => s.name) : []);
		let namespace;
		for (const name of place.namespaces) {
			namespace =
				(namespace
					? namespace.getExports().get(name)
					: moduleSymbol
						? checker.getExportsOfModule(moduleSymbol).find((s) => s.name === name)
						: globalSymbol(checker, scope, name)) ?? fail(key, target.name, `no namespace ${name}`);
			for (const name of namespace.getExports().keys()) inScope.add(name);
		}
		const typeParameters = site.interface ? interfaceTypeParameters(key, target.name, site.interface) : [];
		for (const p of typeParameters) inScope.add(p.name);
		const visible = (name) => inScope.has(name) || globalTypes.has(name);

		// Imports an upstream symbol from the module that exports it, unless the augmentation already
		// sees it there.
		const importUpstream = (name, symbol) => {
			if (symbol.flags & SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
			const { block } = placeOf(declarationsOf(symbol)[0]);
			if (block === "global" || (block === place.block && inScope.has(name))) return true;
			const blockSymbol = ambientModule(checker, block);
			if (!blockSymbol || !checker.getExportsOfModule(blockSymbol).some((s) => s.name === name))
				fail(key, target.name, `${name} is private to "${block}"; write it inline`);
			addImport(block.startsWith("node:") ? block : `node:${block}`, name);
			return true;
		};
		// A name the table writes, as upstream's declaration of the API sees it: "buffer" imports
		// ReadableStream from "node:stream/web", which isn't the global ReadableStream.
		const upstream = (name) => {
			const symbol = checker.resolveName(name, SymbolFlags.Type | SymbolFlags.Namespace, originals[0], false);
			return symbol ? importUpstream(name, symbol) : false;
		};
		// Types an upstream signature names that its module keeps private, like GetCallSitesOptions in
		// "util" on 22 and 24, written out inline: an interface of plain members or a type alias.
		const inlinePrivate = (decl) => {
			const swap = {};
			for (const id of referencedNames(decl)) {
				let symbol = checker.getSymbolAtLocation(id);
				if (!symbol || symbol.flags & SymbolFlags.TypeParameter || visible(id.text)) continue;
				if (symbol.flags & SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
				const declaration = declarationsOf(symbol)[0];
				const { block } = placeOf(declaration);
				const blockSymbol = block !== "global" && ambientModule(checker, block);
				if (block === "global" || checker.getExportsOfModule(blockSymbol).some((s) => s.name === id.text))
					continue;
				if (
					is.isInterfaceDeclaration(declaration) &&
					!declaration.typeParameters &&
					!declaration.heritageClauses
				)
					swap[id.text] = `{ ${declaration.members.map((m) => m.getText()).join(" ")} }`;
				else if (is.isTypeAliasDeclaration(declaration) && !declaration.typeParameters)
					swap[id.text] = `(${declaration.type.getText()})`;
			}
			return swap;
		};
		// Names in an upstream signature: import those the augmentation can't see.
		const importOriginalNames = (decl, swap = {}) => {
			for (const id of referencedNames(decl)) {
				if (Object.hasOwn(swap, id.text) && is.isTypeReferenceNode(id.parent)) continue;
				const symbol = checker.getSymbolAtLocation(id);
				if (!symbol || symbol.flags & SymbolFlags.TypeParameter || visible(id.text)) continue;
				importUpstream(id.text, symbol);
			}
		};

		// `listed` is what the group writes; "// text" in it is a comment above the next signature.
		const isComment = (s) => s.startsWith("//");
		let listed;
		if ("signatures" in entry) {
			listed = entry.signatures;
			const signatures = listed.filter((s) => !isComment(s));
			for (const s of signatures)
				importWrittenNames(key, parse(`declare function f${s};`).statements[0], visible, upstream);
		} else {
			const kept = originals.filter((d) => d.type && returnsOnly(d.type, entry.returns));
			if (!kept.length)
				fail(key, target.name, `no overload returns only ${Object.keys(entry.returns).join(", ")}`);
			const swaps = kept.map((d) => ({ ...inlinePrivate(d), ...entry.returns }));
			listed = kept.map((d, i) => signatureText(d, { swap: swaps[i] }));
			kept.forEach((d, i) => importOriginalNames(d, swaps[i]));
			for (const name of Object.values(entry.returns))
				importWrittenNames(key, parse(`type T = ${name};`), visible, upstream);
		}
		const last = originals.at(-1);
		const lastSwap = inlinePrivate(last);
		if (
			parametersKey(listed.findLast((s) => !isComment(s))) !==
			parametersKey(signatureText(last, { swap: lastSwap }))
		) {
			listed = [...listed, signatureText(last, { thisNever: originals.length > 1, swap: lastSwap })];
			importOriginalNames(last, lastSwap);
		}

		opened = undefined;
		let parent = blocks.get(place.block) ?? blocks.set(place.block, node()).get(place.block);
		for (const name of place.namespaces) parent = childOf(parent, `namespace ${name}`);
		if (site.interface) {
			const parameters = typeParameters.map((p) => p.text).join(", ");
			parent = childOf(parent, `interface ${site.interface.name}${parameters ? `<${parameters}>` : ""}`);
		}
		const declare = (s) =>
			site.kind === "function"
				? `function ${site.name}${s};`
				: site.kind === "call"
					? `${s};`
					: `${site.name}${s};`;
		const lines = listed.map((s) => (isComment(s) ? s : declare(s)));
		const id = `${place.block}:${place.namespaces.join(".")}:${site.interface?.name ?? ""}:${site.name}`;
		if (written.has(id)) {
			// Two entries typed by one interface, like statSync and lstatSync with StatSyncFn.
			if (written.get(id).lines.join() !== lines.join())
				fail(key, target.name, `brands ${site.name} differently than ${written.get(id).key}`);
			continue;
		}
		written.set(id, { key, lines });
		const comment = entry.comment
			? entry.comment
					.split("\n")
					.map((l) => `// ${l}\n`)
					.join("")
			: "";
		if (opened) opened.comment = comment;
		parent.items.push({ text: (opened ? "" : comment) + lines.join("\n") });
	}

	// At the top of a block, a blank line sets off each interface and namespace.
	const render = (n, top = false) =>
		n.items
			.map((item, i) => {
				const text = "text" in item ? item.text : `${item.comment ?? ""}${item.header} {\n${render(item)}\n}`;
				const apart = top && i > 0 && !("text" in item && "text" in n.items[i - 1]);
				return (apart ? "\n" : "") + text;
			})
			.join("\n");
	let text = `// Generated by scripts/generate.mjs from ${target.table}. Do not edit.\n\n${header}\n`;
	for (const [from, names] of [...imports].sort(([a], [b]) => a.localeCompare(b)))
		text += `import type { ${[...names].sort().join(", ")} } from "${from}";\n`;
	text += `\n${prelude}\n`;
	for (const [block, n] of blocks)
		text += `\n${block === "global" ? "declare global" : `declare module "${block}"`} {\n${render(n, true)}\n}\n`;
	if (!imports.size && !/^\s*(import|export)\b/m.test(prelude)) text += "\nexport {};\n";
	const options = await prettier.resolveConfig(outFile);
	const formatted = await prettier.format(text, { ...options, filepath: outFile });
	return { outFile, config, configFile, text: formatted };
};

// Copies a target's @types/node with every table entry written in place, so it needs no
// augmentation:
// - `properties`: a property the type declares gets its type replaced; one it inherits, like
//   Stats#size from StatsBase<T>, is redeclared in the type's own interface with upstream's comment,
//   which TypeScript allows for a subtype.
// - `returns`: each matching overload gets its types swapped where upstream declares it, so calls
//   pick the same overload as before.
// - `signatures`: the branded overloads go before the first original, which calls try first, and
//   replace the originals with the same parameters. When that drops upstream's last signature, the
//   matching branded one is repeated last, since TypeScript reads the last signature when a function
//   is passed as a value or reflected with ReturnType.
// Brands and helpers are written as `import("@all1ndev/branded-builtins").X`, so a global script
// stays a script; every other name must resolve where upstream declares the API. The tables'
// comments stay out: the copy differs from upstream only in its types.
const generateCopy = async (target) => {
	const loaded = loadConfig(target.config);
	const config = target.lib
		? { ...loaded, options: { ...loaded.options, lib: target.lib.map((l) => `lib.${l}.d.ts`) } }
		: loaded;
	const project = createProject([], config.options);
	const { checker, scope, program } = project;
	const from = target.from ? fs.realpathSync(path.join(root, target.from)) : libFolder(program);
	const ours = (node) => !path.relative(from, fs.realpathSync(node.getSourceFile().fileName)).startsWith("..");
	const sameNode = (a, b) => a.getSourceFile().fileName === b.getSourceFile().fileName && a.pos === b.pos;
	const globalTypes = new Set(
		checker.getSymbolsInScope(scope, SymbolFlags.Type | SymbolFlags.Namespace).map((s) => s.name),
	);
	// Where a name the tables write comes from: the brands, or a helper module.
	const modules = new Map();
	for (const name of exportedNames(brandsFile)) modules.set(name, brandsModule);
	for (const [file, specifier] of Object.entries(target.helpers))
		for (const name of exportedNames(file)) modules.set(name, specifier);

	// Table text with each brand and helper qualified by the module that exports it, and a prelude
	// alias replaced by its type. Every other name means what it means where upstream declares the
	// API (`origin`, else `at`); text that lands elsewhere (`at`) names it by its module when it means
	// something else there, as the global TextDecoder's decode names util's TextDecodeOptions.
	let preludes = new Map();
	const resolveSymbol = (symbol) =>
		symbol && symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
	const applyEdits = (text, edits) => {
		for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0]))
			text = text.slice(0, start) + replacement + text.slice(end);
		return text;
	};
	// A prelude alias's type with its type arguments in place of its type parameters, as
	// `Unbranded<T>` in an Array method becomes the conditional type on that T.
	const instantiate = ({ parameters, type }, args) => {
		if (!parameters.length) return type;
		const wrap = (t) => `type X<${parameters.join(", ")}> = ${t};`;
		const [before] = wrap("\0").split("\0");
		const source = parse(wrap(type));
		const edits = referencedNames(source)
			.filter(
				(id) => parameters.includes(id.text) && is.isTypeReferenceNode(id.parent) && !id.parent.typeArguments,
			)
			.map((id) => {
				const arg = args[parameters.indexOf(id.text)];
				const start = id.getStart(source) - before.length;
				return [start, id.end - before.length, /^([\w$.]+|"[^"]*")$/.test(arg) ? arg : `(${arg})`];
			});
		return applyEdits(type, edits);
	};
	// Replaces each prelude alias, its type arguments already qualified, by its qualified type.
	const expandPreludes = (key, text, wrap) => {
		const [before] = wrap("\0").split("\0");
		const source = parse(wrap(text));
		const edits = [];
		let covered = 0;
		for (const id of referencedNames(source)) {
			const reference = id.parent;
			if (!preludes.has(id.text) || isLocalTypeParameter(id) || !is.isTypeReferenceNode(reference)) continue;
			if (reference.getStart(source) < covered) continue;
			const alias = preludes.get(id.text);
			const args = (reference.typeArguments ?? []).map((a) => a.getText(source));
			if (args.length !== alias.parameters.length)
				fail(key, target.name, `${id.text} takes ${alias.parameters.length} type arguments`);
			const start = reference.getStart(source) - before.length;
			edits.push([start, reference.end - before.length, `(${instantiate(alias, args)})`]);
			covered = reference.end;
		}
		// An argument can name another alias.
		return edits.length ? expandPreludes(key, applyEdits(text, edits), wrap) : text;
	};
	const qualify = (key, text, { at, origin = at, wrap = (t) => `type T = ${t};` } = {}) => {
		const [before] = wrap("\0").split("\0");
		const source = parse(wrap(text));
		const edits = [];
		for (const id of referencedNames(source)) {
			const name = id.text;
			if (isLocalTypeParameter(id)) continue;
			const start = id.getStart(source) - before.length;
			if (modules.has(name)) edits.push([start, start, `import("${modules.get(name)}").`]);
			// Expanded once its arguments are qualified.
			else if (preludes.has(name)) continue;
			else {
				const resolveAt = (node) =>
					node &&
					resolveSymbol(checker.resolveName(name, SymbolFlags.Type | SymbolFlags.Namespace, node, false));
				const meant = resolveAt(origin);
				if (!meant) {
					if (!globalTypes.has(name)) fail(key, target.name, `unknown name ${name}`);
					continue;
				}
				const here = origin === at ? meant : resolveAt(at);
				const declaration = declarationsOf(meant)[0];
				if (here && sameNode(declarationsOf(here)[0], declaration)) continue;
				const { block } = placeOf(declaration);
				const module = block !== "global" && ambientModule(checker, block);
				if (!module || !checker.getExportsOfModule(module).some((e) => e.name === name))
					fail(key, target.name, `${name} is private to "${block}"`);
				edits.push([start, start, `import("${block}").`]);
			}
		}
		return expandPreludes(key, applyEdits(text, edits), wrap);
	};

	// Edits per upstream file, and members to add per interface declaration.
	const edits = new Map();
	const addEdit = (node, edit) => {
		const file = node.getSourceFile().fileName;
		(edits.get(file) ?? edits.set(file, []).get(file)).push(edit);
	};
	const lineIndent = (node) => {
		const text = node.getSourceFile().text;
		const lineStart = text.lastIndexOf("\n", node.getStart(node.getSourceFile())) + 1;
		return text.slice(lineStart).match(/^[ \t]*/)[0];
	};
	const additions = [];
	const checks = [];
	const written = new Map();

	const brandProperties = (key, entry) => {
		const site = locate(project, key, target.only, () => true, { type: true });
		const own = declarationsOf(site.interface).filter(
			(d) => (is.isInterfaceDeclaration(d) || is.isClassDeclaration(d)) && ours(d),
		);
		if (!own.length) fail(key, target.name, `${target.from} doesn't declare ${site.interface.name}`);
		const declared = checker.getDeclaredTypeOfSymbol(site.interface);
		for (const [name, branded] of Object.entries(entry.properties)) {
			const property =
				checker.getPropertyOfType(declared, name) ??
				fail(key, target.name, `${site.interface.name} has no property named ${name}`);
			const declarations = declarationsOf(property);
			if (!declarations.every((d) => is.isPropertySignatureDeclaration(d) || is.isPropertyDeclaration(d)))
				fail(key, target.name, `${name} is not a property`);
			if (!declarations.every(ours)) fail(key, target.name, `${name} is declared outside ${target.from}`);
			const text = qualify(key, branded);
			checks.push({ key, name, text, original: checker.typeToString(checker.getTypeOfSymbol(property)) });
			const declaredHere = declarations.filter((d) => own.some((o) => sameNode(o, d.parent)));
			for (const d of declaredHere) {
				if (!d.type) fail(key, target.name, `${name} has no declared type`);
				addEdit(d, { start: d.type.getStart(d.getSourceFile()), end: d.type.end, text });
			}
			if (declaredHere.length) continue;
			// Inherited: redeclare it in the type's first interface (or class) declaration.
			const home = own.find(is.isInterfaceDeclaration) ?? own[0];
			const [base] = declarations;
			const source = base.getSourceFile();
			const docs = source.text.slice(base.pos, base.getStart(source)).match(/\/\*\*[^]*?\*\//g);
			const readonly = base.modifiers?.some((m) => m.kind === SyntaxKind.ReadonlyKeyword) ? "readonly " : "";
			const optional = base.questionToken ? "?" : "";
			let addition = additions.find((a) => sameNode(a.home, home));
			if (!addition) additions.push((addition = { home, members: [] }));
			addition.members.push({ doc: docs?.at(-1), text: `${readonly}${name}${optional}: ${text};` });
		}
	};

	const brandSignatures = (key, entry) => {
		const site = locate(project, key, target.only, () => true);
		const originals = site.declarations;
		if (!originals.length) fail(key, target.name, "has no original declaration");
		// A method the key's type inherits, like the global URL's toString from Object or the global
		// TextDecoder's decode from util's, is added to that type, as an augmentation adds it. The DOM
		// lib declares some of these types too, and its plain members must still match their base.
		const inherited =
			site.kind === "method" &&
			!originals.some((d) => declarationsOf(site.interface).some((o) => sameNode(o, d.parent)));
		if (!inherited && !originals.every(ours)) fail(key, target.name, `is declared outside ${target.from}`);
		// Two keys typed by one interface, like statSync and lstatSync with StatSyncFn.
		const where = (d) => `${d.getSourceFile().fileName}:${d.pos}`;
		const id = [...(inherited ? [where(declarationsOf(site.interface)[0])] : []), ...originals.map(where)].join();
		const { comment: _, only: __, ...brands } = entry;
		if (written.has(id)) {
			if (JSON.stringify(written.get(id).brands) !== JSON.stringify(brands))
				fail(key, target.name, `brands ${site.name} differently than ${written.get(id).key}`);
			return;
		}
		written.set(id, { key, brands });
		const at = originals[0];

		if ("returns" in entry) {
			const kept = originals.filter((d) => d.type && returnsOnly(d.type, entry.returns));
			if (!kept.length)
				fail(key, target.name, `no overload returns only ${Object.keys(entry.returns).join(", ")}`);
			const swap = Object.fromEntries(
				Object.entries(entry.returns).map(([name, branded]) => [name, qualify(key, branded, { at })]),
			);
			for (const d of kept) {
				const source = d.getSourceFile();
				for (const node of [...(d.typeParameters ?? []), ...d.parameters, d.type])
					for (const ref of referencedNames(node))
						if (Object.hasOwn(swap, ref.text) && is.isTypeReferenceNode(ref.parent))
							addEdit(d, { start: ref.getStart(source), end: ref.end, text: swap[ref.text] });
			}
			return;
		}

		const isComment = (s) => s.startsWith("//");
		const wrap = (t) => `declare function f${t};`;
		if (inherited) {
			if (!("signatures" in entry)) fail(key, target.name, "inherits the method; list its signatures");
			const own = declarationsOf(site.interface).filter((d) => is.isInterfaceDeclaration(d) && ours(d));
			if (!own.length) fail(key, target.name, `${target.from} doesn't declare ${site.interface.name}`);
			const last = originals.at(-1);
			const listed = entry.signatures.filter((s) => !isComment(s));
			if (parametersKey(listed.at(-1)) !== parametersKey(signatureText(last)))
				listed.push(signatureText(last, { thisNever: originals.length > 1 }));
			let addition = additions.find((a) => sameNode(a.home, own[0]));
			if (!addition) additions.push((addition = { home: own[0], members: [] }));
			for (const line of listed)
				addition.members.push({
					text: `${site.name}${qualify(key, line, { at: own[0], origin: originals[0], wrap })};`,
				});
			return;
		}
		const branded = entry.signatures.filter((s) => !isComment(s));
		const keyOf = new Map(branded.map((s) => [parametersKey(s), s]));
		const dropped = originals.filter((d) => keyOf.has(parametersKey(signatureText(d))));
		const kept = originals.filter((d) => !dropped.includes(d));
		const lastKey = parametersKey(signatureText(originals.at(-1)));

		const source = at.getSourceFile();
		const name = site.kind === "call" ? "" : at.name.getText(source);
		const prefix = site.kind === "call" ? "" : source.text.slice(at.getStart(source), at.name.getStart(source));
		const declare = (s) => `${prefix}${name}${qualify(key, s, { at, wrap })};`;
		const indent = lineIndent(at);
		const block = branded.map(declare).join(`\n${indent}`);
		// The block goes after the first original's comment, which then documents it. A kept original
		// gets a copy of that comment, so hovering a call that picks it still shows upstream's docs.
		if (dropped.includes(at)) addEdit(at, { start: at.getStart(source), end: at.end, text: block });
		else {
			const doc = source.text
				.slice(at.pos, at.getStart(source))
				.match(/\/\*\*[^]*?\*\//g)
				?.at(-1);
			const text = `${block}\n${indent}${doc ? `${doc}\n${indent}` : ""}`;
			addEdit(at, { start: at.getStart(source), end: at.getStart(source), text });
		}
		for (const d of dropped) if (d !== at) addEdit(d, { start: d.pos, end: d.end, text: "" });
		// Keep upstream's last signature last, or its branded replacement.
		if (keyOf.has(lastKey) && (kept.length || parametersKey(branded.at(-1)) !== lastKey)) {
			const after = kept.at(-1) ?? at;
			addEdit(after, {
				start: after.end,
				end: after.end,
				text: `\n${lineIndent(after)}${declare(keyOf.get(lastKey))}`,
			});
		}
	};

	for (const tableFile of target.tables) {
		const { default: table, prelude = "" } = await import(path.join(root, tableFile));
		// Prelude aliases, like `type BrandedUUID = UUID` for text inside "node:crypto", are written
		// out as their types.
		preludes = new Map();
		for (const statement of parse(prelude).statements)
			if (is.isTypeAliasDeclaration(statement)) {
				const parameters = statement.typeParameters?.map((p) => p.name.text) ?? [];
				const wrap = parameters.length ? (t) => `type X<${parameters.join(", ")}> = ${t};` : undefined;
				const text = statement.type.getText().replace(/\s*\n\s*/g, " ");
				const type = qualify("prelude", text, wrap ? { wrap } : {});
				preludes.set(statement.name.text, { parameters, type });
			}
		for (const [key, value] of Object.entries(table)) {
			const variants = [value].flat().filter((e) => !e.only || e.only.includes(target.only));
			if (variants.length > 1) fail(key, target.name, "has more than one entry for this target");
			const [entry] = variants;
			if (!entry) continue;
			if ("properties" in entry) brandProperties(key, entry);
			else brandSignatures(key, entry);
		}
	}
	for (const { home, members } of additions) {
		const source = home.getSourceFile();
		const close = home.end - 1;
		if (source.text[close] !== "}") throw new Error(`${home.name.text} doesn't end with }`);
		const lineStart = source.text.lastIndexOf("\n", home.getStart(source)) + 1;
		const indent = source.text.slice(lineStart).match(/^[ \t]*/)[0];
		const inner = `${indent}    `;
		const lines = members.flatMap(({ doc, text }) => [
			...(doc ? doc.split("\n").map((l, i) => inner + (i ? ` ${l.trim()}` : l.trim())) : []),
			inner + text,
		]);
		let start = close;
		while (/\s/.test(source.text[start - 1])) start--;
		addEdit(home, { start, end: close, text: `\n${lines.join("\n")}\n${indent}` });
	}

	const edited = (file, text) => {
		const sorted = edits.get(file).toSorted((a, b) => b.start - a.start || b.end - a.end);
		sorted.forEach((edit, i) => {
			if (i > 0 && edit.end > sorted[i - 1].start)
				throw new Error(`overlapping edits in ${path.relative(from, file)}`);
			text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
		});
		return text;
	};
	// The brands package, which the copy peers on.
	const pkg = JSON.parse(fs.readFileSync(path.join(root, "packages/branded-builtins/package.json"), "utf8"));
	if (!target.from)
		return { outFile: path.join(root, target.out), files: libPackages(target, edits, edited, pkg), checks, config };

	// Every upstream file but its package.json and README, and the folders for TypeScript 5.6 and 5.7,
	// which this package doesn't support.
	const skip = new Set(["package.json", "README.md", "ts5.6", "ts5.7"]);
	const files = new Map();
	const walk = (dir) => {
		for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, dirent.name);
			if (dir === from && skip.has(dirent.name)) continue;
			if (dirent.isDirectory()) walk(file);
			else files.set(path.relative(from, file), fs.readFileSync(file, "utf8"));
		}
	};
	walk(from);
	for (const file of edits.keys()) {
		const relative = path.relative(from, fs.realpathSync(file));
		files.set(relative, edited(file, files.get(relative)));
	}

	const upstream = JSON.parse(fs.readFileSync(path.join(from, "package.json"), "utf8"));
	const manifest = {
		name: target.packageName,
		version: upstream.version,
		description: `@types/node ${upstream.version} with branded property types from ${brandsModule}. Install it as an npm alias of @types/node.`,
		keywords: ["typescript", "types", "branded-types", "node"],
		homepage: `${pkg.homepage.replace(/\/tree\/.*$/, "")}/tree/main/${target.out}#readme`,
		bugs: pkg.bugs,
		repository: { ...pkg.repository, directory: target.out },
		license: upstream.license,
		types: upstream.types,
		dependencies: upstream.dependencies,
		peerDependencies: { [brandsModule]: `^${pkg.version}`, typescript: pkg.peerDependencies.typescript },
	};
	files.set("package.json", `${JSON.stringify(manifest, null, "\t")}\n`);
	return { outFile: path.join(root, target.out), files, checks, config };
};

// The folder TypeScript loads its lib files from.
const libFolder = (program) => {
	const es5 = program.getSourceFileNames().find((f) => path.basename(f) === "lib.es5.d.ts");
	if (!es5) throw new Error("the program loaded no lib.es5.d.ts");
	return fs.realpathSync(path.dirname(es5));
};

// The lib packages: with libReplacement on, TypeScript loads lib.es2015.symbol.wellknown.d.ts from
// @typescript/lib-es2015/symbol-wellknown, and lib.dom.d.ts from @typescript/lib-dom, falling back to
// its own file when no package has it. So a package holds only the files a brand edits, under the
// path TypeScript asks for: "<lib>/<rest of the name, joined with ->.d.ts", or "<lib>/index.d.ts".
const libPackageFile = (file) => {
	const [prefix, lib, ...rest] = path
		.basename(file)
		.replace(/\.d\.ts$/, "")
		.split(".");
	if (prefix !== "lib" || !lib) throw new Error(`${file} is not a lib file`);
	return { lib, file: `${rest.length ? rest.join("-") : "index"}.d.ts` };
};
const typescriptVersion = () =>
	JSON.parse(fs.readFileSync(path.join(root, "node_modules/typescript/package.json"), "utf8")).version;
const libPackages = (target, edits, edited, pkg) => {
	const version = typescriptVersion();
	const [major, minor] = version.split(".").map(Number);
	const source = fs.readFileSync(path.join(root, target.readme), "utf8");
	// An HTML comment, which GitHub and npm don't show.
	const readme = `<!-- Generated by scripts/generate.mjs from ${target.readme}. Do not edit. -->\n\n${source}`;
	// TypeScript's license and notice, which Apache-2.0 asks copies to keep.
	const legal = ["LICENSE", "NOTICE.txt"].map((f) => [
		f,
		fs.readFileSync(path.join(root, "node_modules/typescript", f), "utf8"),
	]);
	const files = new Map();
	const libs = new Map();
	for (const file of edits.keys()) {
		const { lib, file: name } = libPackageFile(file);
		files.set(`${target.folderPrefix}${lib}/${name}`, edited(file, fs.readFileSync(file, "utf8")));
		(libs.get(lib) ?? libs.set(lib, []).get(lib)).push(name);
	}
	for (const [lib, names] of [...libs].sort(([a], [b]) => a.localeCompare(b))) {
		if (!readme.includes(`\`${target.packagePrefix}${lib}\``))
			throw new EntryError(`${target.name}: ${target.readme} doesn't list ${target.packagePrefix}${lib}`);
		const folder = `${target.folderPrefix}${lib}`;
		const manifest = {
			name: `${target.packagePrefix}${lib}`,
			version,
			description: `TypeScript ${version}'s "${lib}" lib files with the brands of ${brandsModule} written in. Install it as an npm alias of @typescript/lib-${lib}.`,
			keywords: ["typescript", "types", "branded-types", "lib"],
			homepage: `${pkg.homepage.replace(/\/tree\/.*$/, "")}/tree/main/${target.out}/${folder}#readme`,
			bugs: pkg.bugs,
			repository: { ...pkg.repository, directory: `${target.out}/${folder}` },
			license: "Apache-2.0",
			...(names.includes("index.d.ts") ? { types: "index.d.ts" } : {}),
			peerDependencies: {
				[brandsModule]: `^${pkg.version}`,
				// Lib files change between minors, so each copy serves one.
				typescript: `>=${version} <${major}.${minor + 1}.0-0`,
			},
		};
		files.set(`${folder}/package.json`, `${JSON.stringify(manifest, null, "\t")}\n`);
		files.set(`${folder}/README.md`, readme);
		for (const [name, text] of legal) files.set(`${folder}/${name}`, text);
	}
	return files;
};

// The files a copy commits, so the workspace can install it and GitHub shows each lib package's
// README: every package.json, and the lib packages' READMEs.
const isCommitted = (target, file) =>
	path.basename(file) === "package.json" || (!target.from && path.basename(file) === "README.md");
// What a copy generates in its folder: all of packages/branded-types-node but its hand-written
// README, or every packages/branded-lib-* folder.
const isGenerated = (target, name) => (target.from ? name !== "README.md" : name.startsWith(target.folderPrefix));

// Fails when a committed file differs from the output, and, for the lib packages, when a folder has
// no package or the root package.json doesn't install exactly the packages as @typescript/lib-*.
const verifyCopy = (target, { outFile: out, files }) => {
	const errors = [];
	const committed = [...files.keys()].filter((f) => isCommitted(target, f));
	for (const file of committed) {
		const current = fs.existsSync(path.join(out, file)) ? fs.readFileSync(path.join(out, file), "utf8") : "";
		if (current !== files.get(file)) errors.push(`${target.out}/${file} is out of date: run npm run generate`);
	}
	if (!target.from) {
		const folders = new Set(committed.map((f) => path.dirname(f)));
		for (const name of fs.readdirSync(out))
			if (isGenerated(target, name) && !folders.has(name))
				errors.push(`${target.out}/${name} has no brands: remove it and its root devDependency`);
		const { devDependencies } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
		const libOf = (folder) => folder.slice(target.folderPrefix.length);
		for (const folder of folders)
			if (devDependencies[`@typescript/lib-${libOf(folder)}`] !== `file:${target.out}/${folder}`)
				errors.push(
					`the root package.json must install ${target.out}/${folder} as @typescript/lib-${libOf(folder)}`,
				);
		for (const name of Object.keys(devDependencies))
			if (
				name.startsWith("@typescript/lib-") &&
				!folders.has(target.folderPrefix + name.slice("@typescript/lib-".length))
			)
				errors.push(`the root package.json installs ${name}, which has no brands`);
	}
	for (const error of errors) console.error(error);
	return errors.length === 0;
};

const writeCopy = (target, { outFile: out, files }) => {
	fs.mkdirSync(out, { recursive: true });
	for (const name of fs.readdirSync(out))
		if (isGenerated(target, name)) fs.rmSync(path.join(out, name), { recursive: true });
	for (const [file, text] of files) {
		fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
		fs.writeFileSync(path.join(out, file), text);
	}
};

// Type-checks the copy on its own, and that every branded type narrows the one it replaces.
const checkCopy = (target, { outFile: out, files, checks, config }) => {
	const file = path.join(path.dirname(empty), "check.mts");
	fs.writeFileSync(
		file,
		[
			"export {};",
			...checks.flatMap(({ key, name, text, original }, i) => [
				`// ${key}#${name}`,
				`export declare const branded${i}: ${text};`,
				`export const original${i}: ${original} = branded${i};`,
			]),
		].join("\n"),
	);
	const options = { ...config.options, noEmit: true, declaration: false, emitDeclarationOnly: false };
	delete options.isolatedDeclarations;
	delete options.rootDir;
	delete options.outDir;
	// Loaded the way an install loads it, which undici-types' `/// <reference types="node" />` needs:
	// the workspace installs the copy as its own @types/node, and each lib package as @typescript/lib-*.
	if (target.from) {
		options.typeRoots = [path.join(root, "node_modules/@types")];
		options.types = ["node"];
	} else options.libReplacement = true;
	options.paths = { [brandsModule]: [path.join(root, brandsFile)] };
	for (const [file, specifier] of Object.entries(target.helpers)) options.paths[specifier] = [path.join(root, file)];
	const { program } = createProject([file], options);
	if (!target.from) {
		const loaded = new Set(program.getSourceFileNames().map((f) => fs.realpathSync(f)));
		const missing = [...files.keys()]
			.filter((f) => f.endsWith(".d.ts"))
			.filter((f) => !loaded.has(fs.realpathSync(path.join(out, f))));
		if (missing.length) {
			console.error(
				`TypeScript didn't load ${missing.join(", ")}: list each package in the root package.json and run npm install`,
			);
			return false;
		}
	}
	const diagnostics = [
		...program.getProgramDiagnostics(),
		...program.getGlobalDiagnostics(),
		...program.getSyntacticDiagnostics(),
		...program.getSemanticDiagnostics(),
	];
	if (diagnostics.length) console.error(formatDiagnostics(diagnostics, api).trim());
	return diagnostics.length === 0;
};

const globalSymbol = (checker, scope, name) =>
	checker.getSymbolsInScope(scope, SymbolFlags.Namespace).find((s) => s.name === name);

// An interface's type parameters as upstream declares them, without defaults: every declaration
// of an interface must repeat them, and only one may give a default. A declaration may leave them
// all out when each has a default, like `interface Buffer` in @types/node.
const interfaceTypeParameters = (key, target, symbol) => {
	const texts = new Set();
	let result = [];
	for (const decl of declarationsOf(symbol).filter((d) => is.isInterfaceDeclaration(d) || is.isClassDeclaration(d))) {
		if (!decl.typeParameters?.length) continue;
		result = decl.typeParameters.map((p) => ({
			name: p.name.text,
			text: p.name.text + (p.constraint ? ` extends ${p.constraint.getText()}` : ""),
		}));
		texts.add(result.map((p) => p.text).join(", "));
	}
	if (texts.size > 1)
		fail(key, target, `${symbol.name} declares different type parameters: ${[...texts].join(" / ")}`);
	return result;
};

// Type-checks a generated file on its own against the target's lib and @types/node.
const check = ({ outFile, configs }) => configs.map((config) => checkWith(outFile, config)).every(Boolean);
const checkWith = (outFile, config) => {
	const options = {
		...config.options,
		noEmit: true,
		declaration: false,
		emitDeclarationOnly: false,
		isolatedDeclarations: false,
	};
	delete options.rootDir;
	delete options.outDir;
	const { program } = createProject([outFile], options);
	const diagnostics = [
		...program.getProgramDiagnostics(),
		...program.getGlobalDiagnostics(),
		...program.getSyntacticDiagnostics(),
		...program.getSemanticDiagnostics(),
	];
	if (diagnostics.length) console.error(formatDiagnostics(diagnostics, api).trim());
	return diagnostics.length === 0;
};

await main();

async function main() {
	let ok = true;
	for (const target of targets.filter((t) => !selected.length || selected.includes(t.name))) {
		try {
			if (target.kind === "copy") {
				const result = await generateCopy(target);
				// Only the copies' package.json files and the lib READMEs are committed.
				if (flag("--verify")) {
					if (!verifyCopy(target, result)) ok = false;
					continue;
				}
				writeCopy(target, result);
				console.log(`wrote ${target.from ? target.out : `${target.out}/${target.folderPrefix}*`}`);
				if (flag("--check") && !checkCopy(target, result)) ok = false;
				continue;
			}
			const result = await generate(target);
			const relative = path.relative(root, result.outFile);
			if (flag("--verify")) {
				const current = fs.existsSync(result.outFile) ? fs.readFileSync(result.outFile, "utf8") : "";
				if (current !== result.text) {
					console.error(`${relative} is out of date: run npm run generate`);
					ok = false;
				}
				continue;
			}
			fs.mkdirSync(path.dirname(result.outFile), { recursive: true });
			fs.writeFileSync(result.outFile, result.text);
			console.log(`wrote ${relative}`);
			if (flag("--check") && !check(result)) ok = false;
		} catch (error) {
			if (!(error instanceof EntryError)) throw error;
			console.error(error.message);
			ok = false;
		}
	}
	api.close();
	fs.rmSync(path.dirname(empty), { recursive: true });
	process.exitCode = ok ? 0 : 1;
}
