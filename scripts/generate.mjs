// Generates augmentation files from the brand tables in brands/, one per target version.
//
// For each table entry it finds the original declarations in the target's lib or @types/node,
// writes the branded overloads under the module that declares the API ("fs" or "node:fs"),
// restates the original's last signature after them (with `this: never` when the original has
// several overloads), and imports every name the generated signatures use.
//
// Usage: node scripts/generate.mjs [--out dir] [--check] [--compare] [target...]
//   --out      where to write <target>.ts (default: generated)
//   --check    type-check each generated file against its target (TypeScript 5.9)
//   --compare  compare each generated group with the hand-written one in src/
import fs from "node:fs";
import path from "node:path";
import * as prettier from "prettier";
import ts from "typescript5";

const root = path.resolve(import.meta.dirname, "..");
const targets = [
	{ name: "es2024", table: "brands/es2024.mts", config: "src/es2024/tsconfig.json", helpers: [] },
	{ name: "node22", table: "brands/node.mts", config: "src/node22/tsconfig.json", helpers: ["src/node/types.ts"] },
	{ name: "node24", table: "brands/node.mts", config: "src/node24/tsconfig.json", helpers: ["src/node/types.ts"] },
	{ name: "node26", table: "brands/node.mts", config: "src/node26/tsconfig.json", helpers: ["src/node/types.ts"] },
];
const brandsFile = "src/index.ts";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const outIndex = args.indexOf("--out");
const outDir = path.resolve(root, outIndex >= 0 ? args[outIndex + 1] : "generated");
const selected = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");

class EntryError extends Error {}
const fail = (key, target, message) => {
	throw new EntryError(`${target}: ${key}: ${message}`);
};

const printer = ts.createPrinter({ removeComments: true });
// One spelling per signature, so hand-written and generated text compare equal when they mean the
// same declaration.
const canonical = (signature) => {
	const file = ts.createSourceFile("x.ts", `declare function f${signature};`, ts.ScriptTarget.Latest);
	return printer
		.printNode(ts.EmitHint.Unspecified, file.statements[0], file)
		.replace(/\s+/g, " ")
		.replace(/;? }/g, " }")
		.replace(/, \)/g, ")");
};

const exportedNames = (file) => {
	const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest);
	const names = new Set();
	for (const statement of source.statements) {
		if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause))
			for (const element of statement.exportClause.elements) names.add(element.name.text);
		else if (statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) && statement.name)
			names.add(statement.name.text);
	}
	return names;
};

const loadConfig = (file) =>
	ts.getParsedCommandLineOfConfigFile(
		path.join(root, file),
		{},
		{ ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} },
	);

// Root identifiers of every type reference in a node, which are the names it needs in scope.
const referencedNames = (node) => {
	const names = [];
	const visit = (n) => {
		let name;
		if (ts.isTypeReferenceNode(n)) name = n.typeName;
		else if (ts.isExpressionWithTypeArguments(n)) name = n.expression;
		else if (ts.isTypeQueryNode(n)) name = n.exprName;
		while (name && (ts.isQualifiedName(name) || ts.isPropertyAccessExpression(name)))
			name = ts.isQualifiedName(name) ? name.left : name.expression;
		if (name && ts.isIdentifier(name)) names.push(name);
		ts.forEachChild(n, visit);
	};
	visit(node);
	return names;
};

// The module a declaration sits in ("fs", "node:fs"), or undefined for a global one.
const enclosingModule = (node) => {
	for (let n = node.parent; n; n = n.parent) {
		if (ts.isModuleDeclaration(n) && ts.isStringLiteral(n.name)) return n.name.text;
		if (ts.isModuleDeclaration(n) && n.name.text === "global") return undefined;
	}
	return undefined;
};

// getAmbientModules returns each module as declared upstream; its merged symbol, which also has
// the augmentations' declarations, is the one at a declaration's name.
const ambientModule = (checker, name) => {
	const symbol = checker.getAmbientModules().find((m) => m.name === `"${name}"`);
	return symbol && checker.getSymbolAtLocation(symbol.declarations[0].name);
};

const isSignature = (node) =>
	ts.isFunctionDeclaration(node) || ts.isMethodSignature(node) || ts.isCallSignatureDeclaration(node);

// A signature's text after its name, with type names swapped and `this: never` added on request.
const signatureText = (decl, { swap = {}, thisNever = false } = {}) => {
	const text = (node) => {
		if (!node) return "";
		const source = node.getSourceFile();
		const start = node.getStart(source);
		const edits = referencedNames(node)
			.filter((id) => Object.hasOwn(swap, id.text) && ts.isTypeReferenceNode(id.parent))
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
const parametersKey = (signature) => canonical(signature.replace(/\):[^]*$/, "): void"));

const isUndefined = (n) =>
	n.kind === ts.SyntaxKind.UndefinedKeyword ||
	(ts.isLiteralTypeNode(n) && n.literal.kind === ts.SyntaxKind.UndefinedKeyword);
// Whether every member of a return type is one of the swapped types or undefined.
const returnsOnly = (type, swap) => {
	const members = ts.isUnionTypeNode(type) ? type.types : [type];
	const swapped = members.filter(
		(m) => ts.isTypeReferenceNode(m) && ts.isIdentifier(m.typeName) && Object.hasOwn(swap, m.typeName.text),
	);
	return swapped.length > 0 && members.every((m) => swapped.includes(m) || isUndefined(m));
};

// Finds where a target declares an API: a module function, the call signatures of the interface a
// module constant is typed as, or a method of a global interface.
const locate = (checker, program, key, target, ours) => {
	const dot = key.lastIndexOf(".");
	const [container, member] = [key.slice(0, dot), key.slice(dot + 1)];
	const resolve = (symbol) =>
		symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
	const pick = (declarations) => (declarations ?? []).filter((d) => ours(d.getSourceFile()));
	const interfaceOf = (variable) => {
		const typeNode = variable.declarations?.find(ts.isVariableDeclaration)?.type;
		if (!typeNode || !ts.isTypeReferenceNode(typeNode)) fail(key, target, "is a variable with no named type");
		return resolve(checker.getSymbolAtLocation(typeNode.typeName));
	};

	const moduleSymbol = ambientModule(checker, container) ?? ambientModule(checker, `node:${container}`);
	if (moduleSymbol) {
		const symbol = resolve(checker.getExportsOfModule(moduleSymbol).find((s) => s.name === member));
		if (!symbol) fail(key, target, `"${container}" has no export named ${member}`);
		const declaredIn = enclosingModule(symbol.declarations[0]);
		if (symbol.flags & ts.SymbolFlags.Function)
			return {
				module: declaredIn,
				kind: "function",
				name: member,
				declarations: pick(symbol.declarations).filter(isSignature),
			};
		if (symbol.flags & ts.SymbolFlags.Variable) {
			const type = interfaceOf(symbol);
			const declarations = pick(type.declarations).flatMap((d) =>
				d.members.filter(ts.isCallSignatureDeclaration),
			);
			return { module: enclosingModule(type.declarations[0]), kind: "call", name: type.name, declarations };
		}
		fail(key, target, "is neither a function nor a constant");
	}

	const scope = program.getSourceFiles().find((f) => !ts.isExternalModule(f));
	const global = checker.getSymbolsInScope(scope, ts.SymbolFlags.Value).find((s) => s.name === container);
	if (!global) fail(key, target, `no module or global named ${container}`);
	const type = interfaceOf(global);
	const method = type.members?.get(member);
	if (!method) fail(key, target, `${type.name} has no member named ${member}`);
	return {
		module: undefined,
		kind: "method",
		interface: type.name,
		name: member,
		declarations: pick(method.declarations).filter(isSignature),
	};
};

const generate = async (target) => {
	const config = loadConfig(target.config);
	// Only the lib and @types/node, without this package's augmentations. A program needs a root
	// file to load anything, so it gets an empty one.
	const empty = path.join(root, "__empty__.ts");
	const host = ts.createCompilerHost(config.options);
	const { getSourceFile, fileExists } = host;
	host.fileExists = (file) => file === empty || fileExists.call(host, file);
	host.getSourceFile = (file, ...rest) =>
		file === empty
			? ts.createSourceFile(file, "", ts.ScriptTarget.Latest)
			: getSourceFile.call(host, file, ...rest);
	const program = ts.createProgram({ rootNames: [empty], options: config.options, host });
	const checker = program.getTypeChecker();
	const scope = program.getSourceFiles().find((f) => !ts.isExternalModule(f));
	const globalTypes = new Set(
		checker.getSymbolsInScope(scope, ts.SymbolFlags.Type | ts.SymbolFlags.Namespace).map((s) => s.name),
	);
	const brands = exportedNames(brandsFile);
	const helpers = target.helpers.map((file) => [file, exportedNames(file)]);
	const outFile = path.join(outDir, `${target.name}.ts`);
	const specifier = (file) => {
		const relative = path.relative(path.dirname(outFile), path.join(root, file));
		return relative.startsWith(".") ? relative : `./${relative}`;
	};
	const imports = new Map();
	const addImport = (from, name) => (imports.get(from) ?? imports.set(from, new Set()).get(from)).add(name);
	const table = (await import(path.join(root, target.table))).default;

	const blocks = new Map(); // module name or "global" -> Map(container -> lines)
	const groups = [];
	for (const [key, entry] of Object.entries(table)) {
		const site = locate(checker, program, key, target.name, () => true);
		const originals = site.declarations;
		if (!originals.length) fail(key, target.name, "has no original declaration");
		const moduleSymbol = site.module && ambientModule(checker, site.module);
		const moduleExports = new Set(moduleSymbol ? checker.getExportsOfModule(moduleSymbol).map((s) => s.name) : []);
		const visible = (name) => moduleExports.has(name) || globalTypes.has(name);

		// Names in an upstream signature: import those the augmentation can't see.
		const importOriginalNames = (decl, swap = {}) => {
			for (const id of referencedNames(decl)) {
				if (Object.hasOwn(swap, id.text) && ts.isTypeReferenceNode(id.parent)) continue;
				let symbol = checker.getSymbolAtLocation(id);
				if (!symbol || symbol.flags & ts.SymbolFlags.TypeParameter) continue;
				if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
				const home = enclosingModule(symbol.declarations[0]);
				if (home === undefined || moduleExports.has(id.text)) continue;
				const homeSymbol = ambientModule(checker, home);
				if (!homeSymbol || !checker.getExportsOfModule(homeSymbol).some((s) => s.name === id.text))
					fail(key, target.name, `${id.text} is private to "${home}"; write it inline`);
				addImport(home.startsWith("node:") ? home : `node:${home}`, id.text);
			}
		};
		// Names in a table signature: brands, helpers, or names upstream already has in scope.
		const importTableNames = (signature) => {
			const file = ts.createSourceFile("x.ts", `declare function f${signature};`, ts.ScriptTarget.Latest, true);
			const decl = file.statements[0];
			const typeParameters = new Set(decl.typeParameters?.map((p) => p.name.text));
			for (const id of referencedNames(decl)) {
				const name = id.text;
				if (typeParameters.has(name)) continue;
				const sources = [
					brands.has(name) && brandsFile,
					...helpers.filter(([, n]) => n.has(name)).map(([f]) => f),
				].filter(Boolean);
				if (sources.length && visible(name))
					fail(key, target.name, `${name} is both a brand and an upstream name`);
				if (sources.length) addImport(specifier(sources[0]), name);
				else if (!visible(name)) fail(key, target.name, `unknown name ${name}`);
			}
		};

		let signatures;
		if ("signatures" in entry) {
			signatures = entry.signatures;
			signatures.forEach(importTableNames);
		} else {
			const kept = originals.filter((d) => d.type && returnsOnly(d.type, entry.returns));
			if (!kept.length)
				fail(key, target.name, `no overload returns only ${Object.keys(entry.returns).join(", ")}`);
			signatures = kept.map((d) => signatureText(d, { swap: entry.returns }));
			kept.forEach((d) => importOriginalNames(d, entry.returns));
			Object.values(entry.returns).forEach((name) => importTableNames(`(): ${name}`));
		}
		const last = originals.at(-1);
		if (parametersKey(signatures.at(-1)) !== parametersKey(signatureText(last))) {
			signatures = [...signatures, signatureText(last, { thisNever: originals.length > 1 })];
			importOriginalNames(last);
		}

		const block = site.module ?? "global";
		const container = site.kind === "method" ? site.interface : site.kind === "call" ? site.name : "";
		const lines = blocks.get(block) ?? blocks.set(block, new Map()).get(block);
		const existing = lines.get(container + ":" + site.name);
		const rendered = signatures.map((s) =>
			site.kind === "function"
				? `function ${site.name}${s};`
				: site.kind === "call"
					? `${s};`
					: `${site.name}${s};`,
		);
		if (existing) {
			// Two entries typed by one interface, like statSync and lstatSync with StatSyncFn.
			if (existing.rendered.join() !== rendered.join())
				fail(key, target.name, `brands ${site.name} differently than ${existing.key}`);
			continue;
		}
		lines.set(container + ":" + site.name, { key, container, comment: entry.comment, rendered });
		groups.push({ key, signatures });
	}

	let text = "// Generated by scripts/generate.mjs from " + target.table + ". Do not edit.\n\n";
	for (const [from, names] of [...imports].sort(([a], [b]) => a.localeCompare(b)))
		text += `import type { ${[...names].sort().join(", ")} } from "${from}";\n`;
	for (const [block, entries] of blocks) {
		text += block === "global" ? "\ndeclare global {\n" : `\ndeclare module "${block}" {\n`;
		const byContainer = Map.groupBy(entries.values(), (e) => e.container);
		for (const [container, items] of byContainer) {
			const body = items.map((i) => (i.comment ? `// ${i.comment}\n` : "") + i.rendered.join("\n")).join("\n");
			text += container ? `interface ${container} {\n${body}\n}\n` : `${body}\n`;
		}
		text += "}\n";
	}
	if (!blocks.has("global") && !imports.size) text += "\nexport {};\n";
	const options = await prettier.resolveConfig(outFile);
	fs.mkdirSync(outDir, { recursive: true });
	fs.writeFileSync(outFile, await prettier.format(text, { ...options, filepath: outFile }));
	return { outFile, config, groups };
};

// Type-checks a generated file on its own against the target's lib and @types/node.
const check = ({ outFile, config }) => {
	const program = ts.createProgram({
		rootNames: [outFile],
		options: {
			...config.options,
			noEmit: true,
			declaration: false,
			emitDeclarationOnly: false,
			isolatedDeclarations: false,
			rootDir: undefined,
			outDir: undefined,
		},
	});
	const diagnostics = ts.getPreEmitDiagnostics(program);
	for (const d of diagnostics)
		console.error(
			ts
				.formatDiagnostic(d, {
					getCanonicalFileName: (f) => f,
					getCurrentDirectory: () => root,
					getNewLine: () => "\n",
				})
				.trim(),
		);
	return diagnostics.length === 0;
};

// Compares each generated group with the declarations src/ adds to the same API.
const compare = (target, { groups, config }) => {
	const program = ts.createProgram({ rootNames: config.fileNames, options: config.options });
	const checker = program.getTypeChecker();
	const ours = (file) => file.fileName.includes("/src/");
	let same = true;
	for (const { key, signatures } of groups) {
		const site = locate(checker, program, key, target.name, ours);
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
	try {
		const result = await generate(target);
		console.log(`wrote ${path.relative(root, result.outFile)}`);
		if (flag("--check") && !check(result)) ok = false;
		if (flag("--compare") && !compare(target, result)) ok = false;
	} catch (error) {
		if (!(error instanceof EntryError)) throw error;
		console.error(error.message);
		ok = false;
	}
}
process.exitCode = ok ? 0 : 1;
