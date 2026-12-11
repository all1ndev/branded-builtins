// Fails when an augmented overload group ends in a signature that takes narrower parameters than the
// original's last one. TypeScript reads that last signature when a function is passed as a value or
// reflected with ReturnType or Parameters, so the original has to be restated after the branded ones.
import * as is from "typescript/ast/is";
import { API } from "typescript/sync";

const projects = [
	"test/tsconfig.json",
	"test/tsconfig.node24.json",
	"test/tsconfig.node22.json",
	"test/dom/tsconfig.json",
	"test/es2024/tsconfig.json",
	"test/esnext/tsconfig.json",
];
const isSignature = (node) =>
	is.isFunctionDeclaration(node) ||
	is.isMethodSignatureDeclaration(node) ||
	is.isMethodDeclaration(node) ||
	is.isCallSignatureDeclaration(node);
const isThis = (parameter) => is.isIdentifier(parameter.name) && parameter.name.text === "this";
let failures = 0;

const api = new API({ cwd: process.cwd() });
for (const project of projects) {
	const config = api.parseConfigFile(project);
	const { program, checker } = api
		.createSnapshot({ createPrograms: [{ rootFiles: config.fileNames, compilerOptions: config.options }] })
		.getProjects()[0];
	const isOurs = (node) => node.getSourceFile().fileName.includes("/dist/");
	const sameParameters = (a, b) => {
		if (b.parameters.some(isThis)) return true; // a restated catch-all
		const [pa, pb] = [a, b].map((d) => d.parameters.filter((p) => !isThis(p)));
		if (pa.length !== pb.length) return false;
		return pa.every((da, i) => {
			const db = pb[i];
			if (!!da.questionToken !== !!db.questionToken || !!da.dotDotDotToken !== !!db.dotDotDotToken) return false;
			const [ta, tb] = [checker.getTypeAtLocation(da.name), checker.getTypeAtLocation(db.name)];
			// Type parameters of different declarations only compare equal as text.
			if (checker.typeToString(ta) === checker.typeToString(tb)) return true;
			return checker.isTypeAssignableTo(ta, tb) && checker.isTypeAssignableTo(tb, ta);
		});
	};
	const seen = new Set();
	const visit = (node) => {
		if (isSignature(node) && isOurs(node)) {
			const call = is.isCallSignatureDeclaration(node);
			const symbol = checker.getSymbolAtLocation(call ? node.parent.name : node.name);
			if (symbol && !seen.has(symbol.id)) {
				seen.add(symbol.id);
				const resolved = symbol.declarations.map((handle) => handle.resolve());
				const declarations = call
					? resolved.flatMap((d) => (d.members ?? []).filter(is.isCallSignatureDeclaration))
					: resolved.filter(isSignature);
				const original = declarations.filter((d) => !isOurs(d)).at(-1);
				const last = declarations.filter(isOurs).at(-1);
				if (original && !sameParameters(original, last)) {
					failures++;
					console.error(
						`${project}: restate the original last signature of ${checker.getFullyQualifiedName(symbol)}`,
					);
				}
			}
		}
		node.forEachChild(visit);
	};
	for (const fileName of program.getSourceFileNames())
		if (fileName.includes("/dist/")) visit(program.getSourceFile(fileName));
}
api.close();
process.exitCode = failures ? 1 : 0;
