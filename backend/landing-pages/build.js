// Builds the eight built-in landing pages into rootfs/usr/local/nginx/html/npmpro/ from page-template.html, pages.js,
// page-script.js, texts/<code>.json and the brand logos. The pages are committed; test/landing-pages-build.test.js
// fails when they differ from a fresh build. The bot detection page, challenge.html, is built too, from
// challenge-template.html, challenge-script.js and the same styles, logos and texts: npmpro_pages.lua puts CrowdSec's
// check into it.
// Usage (from backend/): node landing-pages/build.js          writes the pages and prints the CSP hashes of the scripts
//                        node landing-pages/build.js --check  exits 1 when a committed page is stale
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { CHALLENGE_ICONS, CHALLENGE_STATES, ICONS, PAGES, TONES } from "./pages.js";

const HERE = import.meta.dirname;
const REPO = path.join(HERE, "../..");

const PLACEHOLDER = /@@(?<name>[A-Z_]+)@@/gu;
const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const SPECIAL = /[&<>"']/gu;
// the time chip: nginx's UTC text, and for the page script the same moment in ISO 8601 (data-utc) and Settings,
// Landing pages, Visit time (data-visit-time). Single-quoted attributes: the SSI commands inside hold double quotes.
const CHIPS =
	'<div class="chips"><span class="chip">IP <!--# echo var="remote_addr" --></span><span class="chip" data-npmpro-time data-utc=\'<!--# config timefmt="%Y-%m-%dT%H:%M:%SZ" --><!--# echo var="date_gmt" -->\' data-visit-time=\'<!--# echo var="npmpro_visit_time" default="utc" -->\'><!--# config timefmt="%Y-%m-%d %H:%M UTC" --><!--# echo var="date_gmt" --></span></div>';
const CAPTCHA_HEAD = '<script src="{{captcha_frontend_js}}" async defer></script>';
const CAPTCHA_FORM =
	'<form action="" method="POST" id="captcha-form" class="captcha"><div id="captcha" class="{{captcha_frontend_key}}" data-sitekey="{{captcha_site_key}}" data-callback="captchaCallback"></div></form>';

const read = (rel) => readFileSync(path.join(HERE, rel), "utf8");
const escapeHtml = (text) => text.replace(SPECIAL, (char) => ESCAPES[char]);
const logo = (name) =>
	`data:image/svg+xml;base64,${readFileSync(path.join(REPO, "images/brand", name)).toString("base64")}`;

const OUT_DIR = path.join(REPO, "rootfs/usr/local/nginx/html/npmpro");
const CHALLENGE_FILE = path.join(OUT_DIR, "challenge.html");
const STYLE = /<style>\n(?<css>[\s\S]*?)\n<\/style>/u;
// the UI's languages (frontend/translations/ui), English first: the HTML holds its texts, the script the others
const LANGUAGES = ["en", "de", "zh", "fr", "es", "pt", "ru", "it", "nl", "pl", "ja", "ko", "uk"];

/** @returns {Record<string, Record<string, string>>} the texts by language code */
const loadTexts = () => Object.fromEntries(LANGUAGES.map((code) => [code, JSON.parse(read(`texts/${code}.json`))]));

/** @returns {string} the inline script, as every page holds it */
const pageScript = () => read("page-script.js").trim();

const challengeScript = () => read("challenge-script.js").trim();

const hashOf = (script) => `sha256-${createHash("sha256").update(script).digest("base64")}`;

/** @returns {string} the CSP source of the inline script, "sha256-<base64>" */
const scriptHash = () => hashOf(pageScript());

/** @returns {string} the CSP source of the bot detection page's script (only its preview needs it) */
const challengeScriptHash = () => hashOf(challengeScript());

const textsOf = (page, texts) =>
	Object.fromEntries(
		LANGUAGES.map((code) => {
			const own = {
				title: texts[code][`${page.id}.title`],
				text: texts[code][`${page.id}.text`],
				witty: texts[code][`${page.id}.witty`],
				footer: texts[code][`footer.${page.footer}`],
			};
			for (const [key, value] of Object.entries(own)) {
				if (typeof value !== "string" || value.trim() === "")
					throw new Error(`${code}: the ${key} of ${page.id} is missing`);
			}
			return [code, own];
		}),
	);

const codeLine = (page) => {
	if (page.status === null) return '<div class="gap"></div>';
	if (page.fixedStatus) return `<div class="code">${page.status}</div>`;
	return `<div class="code"><!--# echo var="status" default="${page.status}" --></div>`;
};

const fill = (name, values) =>
	read(name).replace(PLACEHOLDER, (whole, key) => {
		if (!Object.hasOwn(values, key)) throw new Error(`${name}: unknown placeholder ${whole}`);
		return values[key];
	});

const toneValues = (tone) => ({
	ACCENT: tone.accent,
	TINT: tone.tint,
	ACCENT_DARK: tone.accentDark,
	TINT_DARK: tone.tintDark,
});

// inside <script>, so no "</script>" can end it early
const scriptJson = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");

/**
 * @param   {Object} page   an entry of PAGES
 * @param   {Object} texts  loadTexts()
 * @returns {string}  the page's HTML
 */
const renderPage = (page, texts) => {
	const own = textsOf(page, texts);
	return fill("page-template.html", {
		...toneValues(TONES[page.tone]),
		HEAD_EXTRA: page.captcha ? CAPTCHA_HEAD : "",
		LOGO_LIGHT: logo("npmpro-horizontal-light.svg"),
		LOGO_DARK: logo("npmpro-horizontal-dark.svg"),
		ICON: ICONS[page.icon],
		TITLE: escapeHtml(own.en.title),
		CODE: codeLine(page),
		TEXT: escapeHtml(own.en.text),
		WITTY: escapeHtml(own.en.witty),
		CAPTCHA: page.captcha ? CAPTCHA_FORM : "",
		CHIPS: page.chips ? CHIPS : "",
		FOOTER: escapeHtml(own.en.footer),
		TEXTS: scriptJson(own),
		SCRIPT: pageScript(),
	});
};

/** @returns {string} the bot detection page, with {{.CrowdsecChallenge}} where CrowdSec's check goes */
const buildChallenge = () => {
	const texts = loadTexts();
	const text = (code, key) => {
		const value = texts[code][key];
		if (typeof value !== "string" || value.trim() === "") throw new Error(`${code}: ${key} is missing`);
		return value;
	};
	const own = Object.fromEntries(
		LANGUAGES.map((code) => [
			code,
			{
				why: text(code, "challenge_why.title"),
				whyText: text(code, "challenge_why.text"),
				footer: text(code, "footer.npmpro"),
				...Object.fromEntries(
					CHALLENGE_STATES.map((state) => [
						state,
						Object.fromEntries(
							["title", "text", "witty"].map((key) => [key, text(code, `challenge_${state}.${key}`)]),
						),
					]),
				),
			},
		]),
	);
	const style = read("page-template.html").match(STYLE).groups.css;
	const tone = toneValues(TONES.blue);
	return fill("challenge-template.html", {
		STYLE: style.replace(PLACEHOLDER, (_, key) => tone[key]),
		LOGO_LIGHT: logo("npmpro-horizontal-light.svg"),
		LOGO_DARK: logo("npmpro-horizontal-dark.svg"),
		ICONS: Object.entries(CHALLENGE_ICONS)
			.map(([state, icon]) => `<span class="i-${state}">${ICONS[icon]}</span>`)
			.join(""),
		TITLE: escapeHtml(own.en.pending.title),
		TEXT: escapeHtml(own.en.pending.text),
		WITTY: escapeHtml(own.en.pending.witty),
		WHY: escapeHtml(own.en.why),
		WHY_TEXT: escapeHtml(own.en.whyText),
		FOOTER: escapeHtml(own.en.footer),
		TEXTS: scriptJson(own),
		SCRIPT: challengeScript(),
	});
};

/** @returns {{ file: string, html: string }[]} the eight pages, in the order of PAGES */
const buildAll = () => {
	const texts = loadTexts();
	return PAGES.map((page) => ({ file: page.file, html: renderPage(page, texts) }));
};

if (process.argv[1] === import.meta.filename) {
	const pages = [
		...buildAll().map(({ file, html }) => ({ file: path.join(OUT_DIR, file), html })),
		{ file: CHALLENGE_FILE, html: buildChallenge() },
	];
	if (process.argv.includes("--check")) {
		const stale = pages.filter(({ file, html }) => {
			try {
				return readFileSync(file, "utf8") !== html;
			} catch {
				return true;
			}
		});
		for (const { file } of stale) console.error(`stale: ${path.relative(REPO, file)}`);
		process.exitCode = stale.length > 0 ? 1 : 0;
	} else {
		mkdirSync(OUT_DIR, { recursive: true });
		for (const { file, html } of pages) writeFileSync(file, html);
		console.log(
			`wrote ${pages.length} pages, scripts: landing pages ${scriptHash()}, bot detection ${challengeScriptHash()}`,
		);
	}
}

export { buildAll, buildChallenge, CHALLENGE_FILE, challengeScriptHash, LANGUAGES, loadTexts, OUT_DIR, scriptHash };
