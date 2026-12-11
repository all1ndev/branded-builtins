// Generates augmentation files from the brand tables in brands/, one per target.
//
// For each table entry it finds the original declarations in the target's lib or @types/node,
// writes the branded overloads where upstream declares the API (the "fs" or "node:fs" module, a
// namespace, a global interface), restates the original's last signature after them (with
// `this: never` when the original has several overloads), and imports every name they use.
//
// Usage: node scripts/generate.mjs [--check] [--verify] [target...]
//   --check    type-check each generated file against its target
//   --verify   write nothing; fail when a generated file differs from the output
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as prettier from "prettier";
import { SyntaxKind } from "typescript/ast";
import * as is from "typescript/ast/is";
import { API, formatDiagnostics, SymbolFlags } from "typescript/sync";

const root = path.resolve(import.meta.dirname, "..");
const nodeHelpers = ["src/node/types.ts"];
const targets = [
	{ name: "es2024", table: "brands/es2024.mts", config: "src/es2024/tsconfig.json", out: "src/es2024/index.ts" },
	{ name: "es2025", table: "brands/es2025.mts", config: "src/es2025/tsconfig.json", out: "src/es2025/index.ts" },
	{ name: "dom", table: "brands/dom.mts", config: "src/dom/tsconfig.json", out: "src/dom/index.ts" },
	{ name: "esnext", table: "brands/esnext.mts", config: "src/esnext/tsconfig.json", out: "src/esnext/index.ts" },
	{
		name: "web",
		table: "brands/web.mts",
		config: [
			"src/shared/tsconfig.json",
			"src/node22/tsconfig.json",
			"src/node24/tsconfig.json",
			"src/node26/tsconfig.json",
		],
		out: "src/shared/web.ts",
	},
	{
		name: "node22",
		table: "brands/node.mts",
		config: "src/node22/tsconfig.json",
		out: "src/node22/augmentations.ts",
		helpers: nodeHelpers,
	},
	{
		name: "node24",
		table: "brands/node.mts",
		config: "src/node24/tsconfig.json",
		out: "src/node24/augmentations.ts",
		helpers: nodeHelpers,
	},
	{
		name: "node26",
		table: "brands/node.mts",
		config: "src/node26/tsconfig.json",
		out: "src/node26/augmentations.ts",
		helpers: nodeHelpers,
	},
];
const brandsFile = "src/index.ts";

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
const locate = ({ checker, scope }, key, target, ours) => {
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
	const segments = path.split(".");
	// Keys start at a module when one has the name; "globalThis." starts at the global instead, for a
	// global like `process` that is also a module.
	const fromGlobal = segments[0] === "globalThis" && segments.length > 1;
	if (fromGlobal) segments.shift();
	const first = segments.shift();
	let current = fromGlobal ? undefined : (ambientModule(checker, first) ?? ambientModule(checker, `node:${first}`));
	if (current) ambientModuleSymbols.add(current);
	else current = global(first, instanceMember ? SymbolFlags.Type | SymbolFlags.Namespace : SymbolFlags.Value);
	if (!current) fail(key, target, `no module or global named ${first}`);

	if (instanceMember !== undefined) {
		for (const segment of segments) {
			current = exportOf(current, segment);
			if (!current) fail(key, target, `no type named ${path}`);
		}
		if (!isType(current)) fail(key, target, `${path} is not an interface or class`);
		return method(current, instanceMember);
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

// A target can list several configs when one file serves several hosts, like src/shared/web.ts for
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
		if (!entry) continue;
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
