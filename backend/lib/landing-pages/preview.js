import { fillPlaceholders } from "./placeholders.js";
import { SAMPLE_STATUS } from "./types.js";

// What a preview shows: the page with sample values, and the bouncer's captcha placeholders (filled by the bouncer for
// visitors) replaced so the page loads no provider script. The bot detection page is shown without
// CrowdSec's check.
const SAMPLE = { remote_addr: "203.0.113.7", host: "example.com" };
const CAPTCHA = {
	"{{captcha_frontend_js}}": "data:,",
	"{{captcha_frontend_key}}": "npmpro-captcha-preview",
	"{{captcha_site_key}}": "",
};

// {{.CrowdsecChallenge}} and the other actions of a page written for CrowdSec, as npmpro_pages.lua reads them
const CHALLENGE_ACTION = /\{\{\.[A-Za-z]+\}\}/gu;

/**
 * @param   {string} html
 * @param   {string} type
 * @param   {Object} [options]
 * @param   {Date}   [options.now]
 * @param   {string} [options.visitTime]  Settings, Landing pages, Visit time ($npmpro_visit_time in nginx)
 * @returns {string}
 */
export const previewHtml = (html, type, { now = new Date(), visitTime = "utc" } = {}) => {
	let page = fillPlaceholders(html, { ...SAMPLE, status: SAMPLE_STATUS[type], npmpro_visit_time: visitTime, now });
	for (const [placeholder, value] of Object.entries(CAPTCHA)) page = page.replaceAll(placeholder, value);
	return type === "challenge" ? page.replace(CHALLENGE_ACTION, "") : page;
};
