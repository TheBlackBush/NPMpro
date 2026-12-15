// Checks that frontend/pnpm-lock.yaml fits package.json and the local patches (patchedDependencies in
// pnpm-workspace.yaml name one version of a package each). An update that moves a patched package makes pnpm refuse the
// install (ERR_PNPM_UNUSED_PATCH), so an update bot pushes package.json alone and the build only says the lockfile is
// outdated. Usage, from the repository root: node .github/scripts/patched-dependencies.js [folder, default frontend]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const folder = process.argv[2] ?? "frontend";
const read = (name) => readFileSync(join(folder, name), "utf8");
// the lines under a top-level key of a pnpm YAML file
const section = (text, key) => text.split(/^(?=\S)/m).find((part) => part.startsWith(`${key}:`)) ?? "";
const keys = (text) => [...text.matchAll(/^ {2}'?([^\s'][^']*?)'?:(?: |$)/gm)].map((match) => match[1]);

const patched = keys(section(read("pnpm-workspace.yaml"), "patchedDependencies"));
if (patched.length === 0) throw new Error(`${folder}/pnpm-workspace.yaml lists no patched packages`);
const lockfile = read("pnpm-lock.yaml");
const locked = keys(section(lockfile, "packages"));
if (locked.length === 0) throw new Error(`${folder}/pnpm-lock.yaml lists no packages`);
const errors = [];

for (const key of patched) {
	const at = key.lastIndexOf("@");
	const name = at > 0 ? key.slice(0, at) : key;
	const versions = locked.filter((entry) => entry.startsWith(`${name}@`)).map((entry) => entry.slice(name.length + 1));
	if (at > 0 ? !versions.includes(key.slice(at + 1)) : versions.length === 0) {
		errors.push(`the patch of ${key} fits no installed version (the lockfile has ${versions.join(", ") || "none"})`);
	}
}

const specifiers = new Map(
	[...section(lockfile, "importers").matchAll(/^ {6}'?([^\s'][^']*?)'?:\n {8}specifier: '?([^'\n]+)'?$/gm)].map(
		(match) => [match[1], match[2]],
	),
);
const manifest = JSON.parse(read("package.json"));
const dependencies = Object.entries({ ...manifest.dependencies, ...manifest.devDependencies });
if (dependencies.length === 0) throw new Error(`${folder}/package.json lists no dependencies`);
for (const [name, wanted] of dependencies) {
	if (specifiers.get(name) !== wanted) {
		errors.push(`package.json wants ${name} ${wanted}, the lockfile has ${specifiers.get(name) ?? "none"}`);
	}
}

if (errors.length > 0) {
	for (const error of errors) console.log(`::error file=${folder}/package.json::${error}`);
	console.log(`Patched packages: ${patched.join(", ") || "none"}.`);
	console.log(`Run pnpm install in ${folder}/. When it stops with ERR_PNPM_UNUSED_PATCH, the update moves a patched package:`);
	console.log("make the patch again for the new version (pnpm patch, pnpm patch-commit) and rename its key.");
	process.exit(1);
}
console.log(`${patched.length} patched packages fit ${folder}/pnpm-lock.yaml`);
