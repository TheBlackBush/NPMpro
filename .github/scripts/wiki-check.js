// Checks the wiki folder: links and anchors between pages, wiki links in the repository and the help pointers, the
// sidebar, images, em dashes and page sizes. Run from the repository root (lint job) or with --root <dir> (the test).
// Usage: node .github/scripts/wiki-check.js [--root <dir>] [--strict-size]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const WIKI_URL = "https://github.com/TheBlackBush/NPMpro/wiki";
// Page names are flat ASCII and anchors are slugs, so a URL ends at the first other character (markup, a quote, a
// template placeholder or trailing punctuation).
const WIKI_URL_PATTERN = /https:\/\/github\.com\/TheBlackBush\/NPMpro\/wiki(?:\/([A-Za-z0-9_-]*))?(?:#([\p{L}\p{M}\p{N}\p{Pc}-]*))?/gu;
const WARN_WORDS = 1800;
const MAX_WORDS = 2500;
const LONG_MARKER = "<!-- wiki-check: long -->";
const OUTSIDE = ["README.md", "compose.yaml", "unraid-npmpro.xml", "rootfs", "frontend/src", "backend"];
const SKIP_DIRS = new Set([".git", "node_modules", "coverage", "dist"]);
const MAX_FILE_BYTES = 1024 * 1024;
const NOT_PAGES = new Set(["_Sidebar", "_Footer"]);

// GitHub's heading slug (github-slugger): lower case, everything but letters, marks, numbers, "_", "-" and spaces
// removed, spaces to hyphens.
export function slug(text) {
	return text
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
		.replace(/ /g, "-");
}

// The text GitHub slugs: inline code, link text and bold kept, markup removed.
export function headingText(raw) {
	return raw
		.replace(/`([^`]*)`/g, "$1")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<[^>]+>/g, "")
		.replace(/\*+/g, "")
		.trim();
}

// Lines outside fenced code blocks, with their 1-based numbers. A fence closes only on a line of the same character,
// at least as long, with no info string (CommonMark).
export function proseLines(markdown) {
	const out = [];
	let fence = null;
	markdown.split("\n").forEach((line, i) => {
		const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
		if (fence) {
			const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
			if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
			return;
		}
		if (m) {
			fence = m[1];
			return;
		}
		out.push({ line: i + 1, text: line });
	});
	return out;
}

export function headings(markdown) {
	return proseLines(markdown).flatMap(({ line, text }) => {
		const m = text.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
		return m ? [{ line, level: m[1].length, text: m[2] }] : [];
	});
}

// Slugs that more than one heading produces (the first keeps the bare slug, the others get -1, -2), with the count.
export function duplicateSlugs(markdown) {
	const counts = new Map();
	for (const { text } of headings(markdown)) {
		const base = slug(headingText(text));
		counts.set(base, (counts.get(base) ?? 0) + 1);
	}
	return new Map([...counts].filter(([, count]) => count > 1));
}

export function anchors(markdown) {
	const seen = new Map();
	const result = new Set();
	for (const { text } of headings(markdown)) {
		const base = slug(headingText(text));
		const count = seen.get(base) ?? 0;
		seen.set(base, count + 1);
		result.add(count === 0 ? base : `${base}-${count}`);
	}
	for (const m of markdown.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) result.add(m[1]);
	return result;
}

function walk(path, files) {
	let stat;
	try {
		stat = statSync(path);
	} catch {
		return;
	}
	if (stat.isDirectory()) {
		for (const name of readdirSync(path)) if (!SKIP_DIRS.has(name)) walk(join(path, name), files);
	} else if (stat.isFile() && stat.size <= MAX_FILE_BYTES) {
		files.push(path);
	}
}

function parseArgs(argv) {
	const options = { root: process.cwd(), strictSize: false };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === "--root") options.root = argv[++i];
		else if (argv[i] === "--strict-size") options.strictSize = true;
		else throw new Error(`unknown argument ${argv[i]}`);
	}
	return options;
}

export function check({ root, strictSize }) {
	const errors = [];
	const warnings = [];
	const report = (list, file, line, message) => list.push({ file: relative(root, file), line, message });
	const error = (file, line, message) => report(errors, file, line, message);
	const warn = (file, line, message) => report(warnings, file, line, message);

	const wikiDir = join(root, "wiki");
	const pages = new Map();
	for (const file of existsSync(wikiDir) ? readdirSync(wikiDir).filter((f) => f.endsWith(".md")) : []) {
		const path = join(wikiDir, file);
		const text = readFileSync(path, "utf8");
		pages.set(file.slice(0, -3), { path, text, anchors: anchors(text), duplicates: duplicateSlugs(text) });
	}

	// One wiki URL (repository file or wiki file): the page and, with a fragment, the anchor must exist.
	const checkWikiUrl = (file, line, page, fragment) => {
		const name = page || "Home";
		const target = pages.get(name);
		if (!target) return error(file, line, `wiki link to the missing page "${name}"`);
		if (fragment && !target.anchors.has(fragment)) error(file, line, `wiki link to the missing anchor "${name}#${fragment}"`);
		else if (fragment) warnAmbiguous(file, line, name, fragment);
	};
	// A link to a bare slug that several headings share lands on the first of them.
	const warnAmbiguous = (file, line, name, fragment) => {
		const count = pages.get(name)?.duplicates.get(fragment);
		if (count) warn(file, line, `anchor "${name}#${fragment}" is ambiguous: ${count} headings share it`);
	};
	const scanUrls = (file, line, text) => {
		for (const m of text.matchAll(WIKI_URL_PATTERN)) {
			checkWikiUrl(file, line, m[1] ?? "", m[2] ?? "");
		}
	};

	// Check 1 and 4: links, anchors and images inside the wiki; Check 2 for the wiki URLs in the wiki.
	for (const [name, page] of pages) {
		for (const { line, text } of proseLines(page.text)) {
			const stripped = text.replace(/`[^`]*`/g, "");
			const targets = [
				...[...stripped.matchAll(/\]\(\s*<?((?:[^()\s>]|\([^()\s]*\))*)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g)].map((m) => m[1]),
				...[...stripped.matchAll(/\bsrc="([^"]*)"/g)].map((m) => m[1]),
				...[...stripped.matchAll(/\bsrcset="([^"]*)"/g)].flatMap((m) =>
					m[1]
						.split(",")
						.map((part) => part.trim().split(/\s+/)[0])
						.filter(Boolean),
				),
			];
			for (const target of targets) {
				if (target.startsWith(WIKI_URL)) continue;
				if (/^(https?:|mailto:|tel:)/.test(target)) continue;
				if (target.startsWith("#")) {
					if (!page.anchors.has(target.slice(1))) error(page.path, line, `missing anchor "${target}" on ${name}`);
					else warnAmbiguous(page.path, line, name, target.slice(1));
				} else if (target.startsWith("images/")) {
					if (!existsSync(join(wikiDir, target))) error(page.path, line, `missing image "${target}"`);
				} else if (/^[^/.#]+(#.*)?$/.test(target)) {
					const [pageName, fragment] = target.split("#");
					const to = pages.get(pageName);
					if (!to) error(page.path, line, `link to the missing page "${pageName}"`);
					else if (fragment !== undefined && !to.anchors.has(fragment))
						error(page.path, line, `missing anchor "${pageName}#${fragment}"`);
					else if (fragment !== undefined) warnAmbiguous(page.path, line, pageName, fragment);
				} else {
					error(page.path, line, `unknown link form "${target}"`);
				}
			}
			scanUrls(page.path, line, text);
		}
	}

	// Check 2: wiki URLs in the other files of the repository.
	const outside = [];
	for (const entry of OUTSIDE) walk(join(root, entry), outside);
	for (const file of outside) {
		const buffer = readFileSync(file);
		if (buffer.includes(0)) continue;
		buffer
			.toString("utf8")
			.split("\n")
			.forEach((text, i) => {
				scanUrls(file, i + 1, text);
			});
	}

	// Check 2: the help pointers "More in the wiki: Page One (Section) and Home."
	const titles = new Map();
	for (const [name, page] of pages) {
		const h1 = headings(page.text).find((h) => h.level === 1);
		titles.set(name, [name, name.replace(/-/g, " "), ...(h1 ? [headingText(h1.text)] : [])]);
	}
	const allTitles = [...titles.entries()]
		.filter(([name]) => !NOT_PAGES.has(name))
		.flatMap(([, list]) => list)
		.sort((a, b) => b.length - a.length);
	const helpDir = join(root, "frontend/translations/help/en");
	for (const file of existsSync(helpDir) ? readdirSync(helpDir).filter((f) => f.endsWith(".md")) : []) {
		const path = join(helpDir, file);
		readFileSync(path, "utf8")
			.split("\n")
			.forEach((text, i) => {
				const m = text.match(/More in the wiki: (.+)$/);
				if (!m) return;
				let rest = m[1]
					.replace(/\([^)]*\)/g, "")
					.replace(/\s+/g, " ")
					.replace(/\.\s*$/, "")
					.trim();
				while (rest) {
					const title = allTitles.find((t) => rest.startsWith(t));
					if (!title) return error(path, i + 1, `help pointer matches no wiki page: "${rest}"`);
					rest = rest.slice(title.length);
					if (rest === "") break;
					const sep = [", ", " and "].find((s) => rest.startsWith(s));
					if (!sep) return error(path, i + 1, `help pointer matches no wiki page: "${rest}"`);
					rest = rest.slice(sep.length);
				}
			});
	}

	// Check 3: every page is in the sidebar and every <summary> is followed by an empty line.
	const sidebar = pages.get("_Sidebar");
	if (sidebar) {
		const linked = new Set();
		for (const m of sidebar.text.matchAll(/\]\(\s*<?([^)\s>]*)/g)) {
			const target = m[1].startsWith(WIKI_URL) ? m[1].slice(WIKI_URL.length + 1) : m[1];
			linked.add(target.split("#")[0]);
		}
		for (const name of pages.keys()) {
			if (!NOT_PAGES.has(name) && !linked.has(name)) error(sidebar.path, 1, `the page "${name}" is not in the sidebar`);
		}
		const lines = sidebar.text.split("\n");
		lines.forEach((text, i) => {
			if (text.includes("<summary") && (lines[i + 1] ?? "").trim() !== "") {
				error(sidebar.path, i + 1, "<summary> must be followed by an empty line");
			}
		});
	}

	// Check 5 and 6: em dashes and sizes.
	const readme = join(root, "README.md");
	if (existsSync(readme)) {
		readFileSync(readme, "utf8")
			.split("\n")
			.forEach((text, i) => {
				if (text.includes("\u2014")) error(readme, i + 1, "em dash");
			});
	}
	for (const [name, page] of pages) {
		page.text.split("\n").forEach((text, i) => {
			if (text.includes("\u2014")) error(page.path, i + 1, "em dash");
		});
		if (NOT_PAGES.has(name) || page.text.split("\n")[0] === LONG_MARKER) continue;
		const words = page.text.split(/\s+/).filter(Boolean).length;
		if (words > MAX_WORDS) {
			const message = `${words} words, more than ${MAX_WORDS}: split the page or mark it with ${LONG_MARKER}`;
			if (strictSize) error(page.path, 1, message);
			else warn(page.path, 1, message);
		} else if (words > WARN_WORDS) {
			warn(page.path, 1, `${words} words, more than ${WARN_WORDS}`);
		}
	}

	return { errors, warnings };
}

function main() {
	const { errors, warnings } = check(parseArgs(process.argv.slice(2)));
	for (const { file, line, message } of errors) console.log(`::error file=${file},line=${line}::${message}`);
	for (const { file, line, message } of warnings) console.log(`::warning file=${file},line=${line}::${message}`);
	console.log(`wiki-check: ${errors.length} errors, ${warnings.length} warnings`);
	process.exit(errors.length > 0 ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
