// Compares what `cscli explain -v` printed for NPMpro's real log lines with what log-sample-check.js knows about them.
// cscli has no machine-readable output, so this reads its text: one block per line, with the fields each parser set.
// Usage: node .github/scripts/crowdsec-explain-check.js <folder>
// The folder holds samples.json (a list of { file, line, want }) and, per log file, <file>.explain.txt.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const NEXT_BLOCK = /\n(?=line: )/;
const META = /[├└] (?:create|update) evt\.Meta\.(\w+) : (.*)$/;

/**
 * The parsed lines of one explain output: whether a parser read the line, and its meta fields.
 * @param {string} text
 * @returns {Map<string, {parsed: boolean, meta: Object<string, string>}>}
 */
export function readExplain(text) {
	const lines = new Map();
	for (const block of text.split(NEXT_BLOCK)) {
		if (!block.startsWith("line: ")) continue;
		const [first, ...rest] = block.split("\n");
		const line = first.slice("line: ".length).trimEnd();
		// the block of a scenario overflow has no line
		if (line === "") continue;
		const meta = {};
		let parsed = false;
		for (const row of rest) {
			// also "parser success, ignored by whitelist (...)": a private client address
			if (row.includes("-------- parser success")) parsed = true;
			const found = META.exec(row);
			// an update prints "old -> new"
			if (found) meta[found[1]] = found[2].split(" -> ").at(-1).trim();
		}
		lines.set(line, { parsed, meta });
	}
	return lines;
}

/**
 * The files whose explain output has no line block at all: cscli failed or its text format changed.
 * @param {Object<string, string>} outputs  the explain text per log file
 * @returns {string[]}
 */
export function unreadable(outputs) {
	return Object.entries(outputs)
		.filter(([, text]) => readExplain(text).size === 0)
		.map(([file]) => file);
}

/**
 * The differences between the samples and the explain outputs, one text per problem.
 * @param {{file: string, line: string, want: Object<string, string>}[]} samples
 * @param {Object<string, string>} outputs  the explain text per log file
 * @returns {string[]}
 */
export function compare(samples, outputs) {
	const problems = [];
	const skip = unreadable(outputs);
	const read = Object.fromEntries(Object.entries(outputs).map(([file, text]) => [file, readExplain(text)]));
	for (const { file, line, want } of samples) {
		if (skip.includes(file)) continue;
		const got = read[file]?.get(line.trimEnd());
		if (got === undefined) {
			problems.push(`${file}: cscli explain printed nothing for: ${line}`);
		} else if (got.parsed) {
			for (const [name, value] of Object.entries(want)) {
				if ((got.meta[name] ?? "") !== value)
					problems.push(`${file}: ${name} is "${got.meta[name] ?? ""}", expected "${value}": ${line}`);
			}
		} else {
			problems.push(`${file}: no parser reads this line: ${line}`);
		}
	}
	return problems;
}

// the text of a workflow command property: % and line breaks would end the annotation early
const escape = (text) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const FILES = ["access.log", "stream.log", "error.log", "tls.log"];

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const folder = process.argv[2];
	const samples = JSON.parse(readFileSync(path.join(folder, "samples.json"), "utf8"));
	const missing = FILES.filter((file) => !samples.some((sample) => sample.file === file));
	if (missing.length > 0) throw new Error(`samples.json has no sample of ${missing.join(", ")}`);
	const outputs = {};
	for (const file of FILES) {
		const output = path.join(folder, `${file}.explain.txt`);
		outputs[file] = existsSync(output) ? readFileSync(output, "utf8") : "";
	}
	const broken = unreadable(outputs);
	for (const file of broken) {
		const failed = existsSync(path.join(folder, `${file}.explain.failed`)) ? " (cscli exited with an error)" : "";
		console.log(`::error title=CrowdSec explain output not understood::${file}: no line block in the output of cscli explain${failed}, check the CrowdSec image version`);
	}
	const problems = compare(samples, outputs);
	for (const problem of problems) console.log(`::error title=CrowdSec parser does not read our logs::${escape(problem)}`);
	if (broken.length + problems.length > 0) process.exit(1);
	console.log(`the published parser reads all ${samples.length} log lines`);
}
