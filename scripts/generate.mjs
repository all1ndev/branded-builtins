// Generates augmentation files from the brand tables in brands/, one per target.
//
// For each table entry it finds the original declarations in the target's lib or @types/node,
// writes the branded overloads where upstream declares the API (the "fs" or "node:fs" module, a
// namespace, a global interface), restates the original's last signature after them (with
// `this: never` when the original has several overloads), and imports every name they use.
//
// Usage: node scripts/generate.mjs [--check] [--compare] [--verify] [target...]
//   --check    type-check each generated file against its target
//   --compare  compare each generated group with the declarations src/ has for the same API
//   --verify   write nothing; fail when a checked-in generated file differs from the output
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as prettier from "prettier";
import { SyntaxKind } from "typescript/ast";
import * as is from "typescript/ast/is";
import { API, formatDiagnostics, SymbolFlags } from "typescript/sync";

const root = path.resolve(import.meta.dirname, "..");
// Targets whose output is under generated/ are prototypes: written there and not verified.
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
		out: "generated/node22.ts",
		helpers: nodeHelpers,
	},
	{
		name: "node24",
		table: "brands/node.mts",
		config: "src/node24/tsconfig.json",
		out: "generated/node24.ts",
		helpers: nodeHelpers,
	},
	{
		name: "node26",
		table: "brands/node.mts",
		config: "src/node26/tsconfig.json",
		out: "generated/node26.ts",
		helpers: nodeHelpers,
	},
];
const brandsFile = "src/index.ts";
const checkedIn = (target) => !target.out.startsWith("generated/");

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
// One spelling per signature, so hand-written and generated text compare equal when they mean the
// same declaration.
const canonical = (signature) =>
	print(parse(`declare function f${withoutComments(signature)};`).statements[0])
		.replace(/;? }/g, " }")
		.replace(/, \)/g, ")");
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

// Where a declaration sits: its ambient module ("fs", "node:fs") or "global", and the namespaces
// around it, outermost first.
const placeOf = (node) => {
	const namespaces = [];
	for (let n = node.parent; n; n = n.parent) {
		if (is.isModuleDeclaration(n) && is.isStringLiteral(n.name)) return { block: n.name.text, namespaces };
		// `global { }` inside a module, as @types/node declares its globals.
		if (is.isModuleDeclaration(n) && n.name.text === "global") return { block: "global", namespaces };
		if (is.isModuleDeclaration(n)) namespaces.unshift(n.name.text);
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

// Finds where a target declares an API. A key is a path from a module or a global:
//   "fs.readFileSync", "Intl.getCanonicalLocales", "encodeURI"   a function
//   "fs.statSync"                                                the interface a constant is typed as
//   "Math.floor", "Intl.DateTimeFormat.supportedLocalesOf"       a method of a value's interface
//   "Array#includes", "Intl.DateTimeFormat#resolvedOptions"      a method of the interface named before #
const locate = ({ checker, scope }, key, target, ours) => {
	const resolve = (symbol) =>
		symbol && symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
	const pick = (declarations) => (declarations ?? []).filter((d) => ours(d.getSourceFile()));
	const isNamespace = (symbol) => symbol.flags & (SymbolFlags.ValueModule | SymbolFlags.NamespaceModule);
	const exportOf = (symbol, name) =>
		resolve(
			ambientModuleSymbols.has(symbol)
				? checker.getExportsOfModule(symbol).find((s) => s.name === name)
				: symbol.getExports().get(name),
		);
	const ambientModuleSymbols = new Set();
	const global = (name, meaning) => checker.getSymbolsInScope(scope, meaning).find((s) => s.name === name);
	const interfaceOf = (symbol) => {
		const typeNode = declarationsOf(symbol).find(is.isVariableDeclaration)?.type;
		if (!typeNode || !is.isTypeReferenceNode(typeNode))
			fail(key, target, `${symbol.name} has an anonymous type, which can't be augmented`);
		const type = resolve(checker.getSymbolAtLocation(typeNode.typeName));
		if (!(type.flags & SymbolFlags.Interface)) fail(key, target, `${symbol.name}'s type is not an interface`);
		return type;
	};
	// A member the interface declares or inherits, like the global URL's toString from the "url"
	// module's URL class in @types/node.
	const method = (type, name) => {
		const declared = checker.getDeclaredTypeOfSymbol(type);
		// A computed name like "[Symbol.iterator]" is found by its declarations' text.
		const member = name.startsWith("[")
			? checker
					.getPropertiesOfType(declared)
					.find((p) => declarationsOf(p).some((d) => d.name?.getText() === name))
			: checker.getPropertyOfType(declared, name);
		if (!member) fail(key, target, `${type.name} has no member named ${name}`);
		const declarations = pick(declarationsOf(member)).filter(isSignature);
		return { kind: "method", interface: type, name, declarations };
	};

	const [path, instanceMember] = key.split("#");
	const segments = path.split(".");
	const first = segments.shift();
	let current = ambientModule(checker, first) ?? ambientModule(checker, `node:${first}`);
	if (current) ambientModuleSymbols.add(current);
	else current = global(first, instanceMember ? SymbolFlags.Type | SymbolFlags.Namespace : SymbolFlags.Value);
	if (!current) fail(key, target, `no module or global named ${first}`);

	if (instanceMember !== undefined) {
		for (const segment of segments) {
			current = exportOf(current, segment);
			if (!current) fail(key, target, `no type named ${path}`);
		}
		if (!(current.flags & SymbolFlags.Interface)) fail(key, target, `${path} is not an interface`);
		return method(current, instanceMember);
	}
	if (!segments.length) {
		if (!(current.flags & SymbolFlags.Function)) fail(key, target, "is not a global function");
		return { kind: "function", name: first, declarations: pick(declarationsOf(current)).filter(isSignature) };
	}
	const member = segments.pop();
	for (const segment of segments) {
		if (!isNamespace(current)) fail(key, target, `${current.name} is not a module or namespace`);
		current = exportOf(current, segment);
		if (!current) fail(key, target, `no export named ${segment}`);
	}
	if (!isNamespace(current) || current.flags & SymbolFlags.Variable) return method(interfaceOf(current), member);
	const symbol = exportOf(current, member);
	if (!symbol) fail(key, target, `${current.name.replace(/"/g, "")} has no export named ${member}`);
	if (symbol.flags & SymbolFlags.Function)
		return { kind: "function", name: member, declarations: pick(declarationsOf(symbol)).filter(isSignature) };
	if (symbol.flags & SymbolFlags.Variable) {
		const type = interfaceOf(symbol);
		const declarations = pick(declarationsOf(type)).flatMap((d) => d.members.filter(is.isCallSignatureDeclaration));
		return { kind: "call", interface: type, name: type.name, declarations };
	}
	fail(key, target, "is neither a function nor a constant");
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

	// Names in text this package writes: brands, helpers, the prelude's own, or names upstream
	// already has in scope where the text goes.
	const preludeFile = parse(prelude);
	const preludeNames = new Set(preludeFile.statements.filter((s) => s.name).map((s) => s.name.text));
	const importWrittenNames = (key, node, visible) => {
		for (const id of referencedNames(node)) {
			const name = id.text;
			if (isLocalTypeParameter(id) || preludeNames.has(name)) continue;
			const sources = [brands.has(name) && brandsFile, ...helpers.filter(([, n]) => n.has(name)).map(([f]) => f)];
			const source = sources.find(Boolean);
			if (source && visible(name)) fail(key, target.name, `${name} is both a brand and an upstream name`);
			if (source) addImport(specifier(source), name);
			else if (!visible(name)) fail(key, target.name, `unknown name ${name}`);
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
	const groups = [];
	const written = new Map();

	for (const [key, entry] of Object.entries(table)) {
		if (entry.only && !entry.only.includes(target.name)) continue;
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
				(namespace ? namespace.getExports().get(name) : globalSymbol(checker, scope, name)) ??
				fail(key, target.name, `no namespace ${name}`);
			for (const name of namespace.getExports().keys()) inScope.add(name);
		}
		const typeParameters = site.interface ? interfaceTypeParameters(key, target.name, site.interface) : [];
		for (const p of typeParameters) inScope.add(p.name);
		const visible = (name) => inScope.has(name) || globalTypes.has(name);

		// Names in an upstream signature: import those the augmentation can't see.
		const importOriginalNames = (decl, swap = {}) => {
			for (const id of referencedNames(decl)) {
				if (Object.hasOwn(swap, id.text) && is.isTypeReferenceNode(id.parent)) continue;
				let symbol = checker.getSymbolAtLocation(id);
				if (!symbol || symbol.flags & SymbolFlags.TypeParameter || visible(id.text)) continue;
				if (symbol.flags & SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
				const { block } = placeOf(declarationsOf(symbol)[0]);
				const blockSymbol = block !== "global" && ambientModule(checker, block);
				if (!blockSymbol || !checker.getExportsOfModule(blockSymbol).some((s) => s.name === id.text))
					fail(key, target.name, `${id.text} is private to "${block}"; write it inline`);
				addImport(block.startsWith("node:") ? block : `node:${block}`, id.text);
			}
		};

		// `listed` is what the group writes; "// text" in it is a comment above the next signature.
		const isComment = (s) => s.startsWith("//");
		let listed;
		if ("signatures" in entry) {
			listed = entry.signatures;
			const signatures = listed.filter((s) => !isComment(s));
			for (const s of signatures)
				importWrittenNames(key, parse(`declare function f${s};`).statements[0], visible);
		} else {
			const kept = originals.filter((d) => d.type && returnsOnly(d.type, entry.returns));
			if (!kept.length)
				fail(key, target.name, `no overload returns only ${Object.keys(entry.returns).join(", ")}`);
			listed = kept.map((d) => signatureText(d, { swap: entry.returns }));
			kept.forEach((d) => importOriginalNames(d, entry.returns));
			for (const name of Object.values(entry.returns))
				importWrittenNames(key, parse(`type T = ${name};`), visible);
		}
		const last = originals.at(-1);
		if (parametersKey(listed.findLast((s) => !isComment(s))) !== parametersKey(signatureText(last))) {
			listed = [...listed, signatureText(last, { thisNever: originals.length > 1 })];
			importOriginalNames(last);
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
		groups.push({ key, signatures: listed.filter((s) => !isComment(s)) });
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
	return { outFile, config, configFile, groups, text: formatted };
};

const globalSymbol = (checker, scope, name) =>
	checker.getSymbolsInScope(scope, SymbolFlags.Namespace).find((s) => s.name === name);

// An interface's type parameters as upstream declares them, without defaults: every declaration
// of an interface must repeat them, and only one may give a default.
const interfaceTypeParameters = (key, target, symbol) => {
	const texts = new Set();
	let result = [];
	for (const decl of declarationsOf(symbol).filter(is.isInterfaceDeclaration)) {
		result = (decl.typeParameters ?? []).map((p) => ({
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

// Compares each generated group with the declarations src/ has for the same API.
const compare = (target, { groups, configs }) =>
	configs.map((config) => compareWith(target, groups, config)).every(Boolean);
const compareWith = (target, groups, config) => {
	const project = createProject(config.fileNames, config.options);
	const ours = (file) => file.fileName.includes("/src/");
	let same = true;
	for (const { key, signatures } of groups) {
		const site = locate(project, key, target.name, ours);
		const written = site.declarations.map((d) => canonical(signatureText(d)));
		const generated = signatures.map(canonical);
		if (written.join("\n") === generated.join("\n")) console.log(`same  ${target.name} ${key}`);
		else {
			same = false;
			const file = path.relative(root, site.declarations[0]?.getSourceFile().fileName ?? "(none)");
			console.log(`diff  ${target.name} ${key} (${file})`);
			for (const s of written) console.log(`  ${generated.includes(s) ? " " : "-"} ${s}`);
			for (const s of generated) if (!written.includes(s)) console.log(`  + ${s}`);
		}
	}
	return same;
};

let ok = true;
for (const target of targets.filter((t) => !selected.length || selected.includes(t.name))) {
	if (flag("--verify") && !checkedIn(target)) continue;
	try {
		const result = await generate(target);
		const relative = path.relative(root, result.outFile);
		if (flag("--compare") && !compare(target, result)) ok = false;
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
