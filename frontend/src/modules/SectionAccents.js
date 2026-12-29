// every section key of the app; sectionAccent gives the ones without an accent (settings) the primary look
const SECTIONS = Object.freeze([
	"proxyHosts",
	"redirectionHosts",
	"deadHosts",
	"streams",
	"accessLists",
	"certificates",
	"dnsCredentials",
	"dnsDomains",
	"ddns",
	"users",
	"auditLog",
	"monitoring",
	"settings",
]);

/**
 * The accent of each section, a tone of the logo (tokens --accent-<name> in globals.css, registered as
 * section-<name> colours). It marks the page: title icon, count badge, empty-state icon and the active link of the
 * menu. Buttons stay primary. Class names are written out in full so Tailwind finds them.
 *
 * text: icon and dot colour; bg: tinted fill (text on it stays text-foreground); border: tinted edge;
 * underline: link underline of the top bar (open page, pointer, keyboard focus); marker: active link marker of the sidebar (the brand gradient,
 * vertical, for the items without a section colour)
 */
const PRIMARY_ACCENT = Object.freeze({
	text: "text-primary",
	bg: "bg-primary/15",
	border: "border-primary/40",
	underline: "after:bg-[image:var(--brand-gradient)]",
	marker: "data-[active=true]:before:bg-[image:var(--brand-gradient-y)]",
});

const PROXY = Object.freeze({
	text: "text-section-proxy",
	bg: "bg-section-proxy/15",
	border: "border-section-proxy/40",
	underline: "after:bg-section-proxy",
	marker: "data-[active=true]:before:bg-section-proxy",
});
const REDIRECTION = Object.freeze({
	text: "text-section-redirection",
	bg: "bg-section-redirection/15",
	border: "border-section-redirection/40",
	underline: "after:bg-section-redirection",
	marker: "data-[active=true]:before:bg-section-redirection",
});
const DEAD = Object.freeze({
	text: "text-section-dead",
	bg: "bg-section-dead/15",
	border: "border-section-dead/40",
	underline: "after:bg-section-dead",
	marker: "data-[active=true]:before:bg-section-dead",
});
const STREAMS = Object.freeze({
	text: "text-section-streams",
	bg: "bg-section-streams/15",
	border: "border-section-streams/40",
	underline: "after:bg-section-streams",
	marker: "data-[active=true]:before:bg-section-streams",
});
const CERTIFICATES = Object.freeze({
	text: "text-section-certificates",
	bg: "bg-section-certificates/15",
	border: "border-section-certificates/40",
	underline: "after:bg-section-certificates",
	marker: "data-[active=true]:before:bg-section-certificates",
});
const ACCESS = Object.freeze({
	text: "text-section-access",
	bg: "bg-section-access/15",
	border: "border-section-access/40",
	underline: "after:bg-section-access",
	marker: "data-[active=true]:before:bg-section-access",
});
const USERS = Object.freeze({
	text: "text-section-users",
	bg: "bg-section-users/15",
	border: "border-section-users/40",
	underline: "after:bg-section-users",
	marker: "data-[active=true]:before:bg-section-users",
});

const MONITORING = Object.freeze({
	text: "text-section-monitoring",
	bg: "bg-section-monitoring/15",
	border: "border-section-monitoring/40",
	underline: "after:bg-section-monitoring",
	marker: "data-[active=true]:before:bg-section-monitoring",
});

// settings has none: it keeps the primary look
const SECTION_ACCENTS = Object.freeze({
	proxyHosts: PROXY,
	redirectionHosts: REDIRECTION,
	deadHosts: DEAD,
	streams: STREAMS,
	certificates: CERTIFICATES,
	dnsCredentials: CERTIFICATES,
	dnsDomains: CERTIFICATES,
	ddns: CERTIFICATES,
	accessLists: ACCESS,
	users: USERS,
	auditLog: USERS,
	monitoring: MONITORING,
});

// the main nav links (Navigation.js ids) that belong to a section
const NAV_SECTIONS = Object.freeze({
	"proxy-hosts": "proxyHosts",
	"redirection-hosts": "redirectionHosts",
	"dead-hosts": "deadHosts",
	streams: "streams",
	certificates: "certificates",
	"access-lists": "accessLists",
	monitoring: "monitoring",
});

/**
 * The accent classes of a section; the primary look for a page without one
 *
 * @param   {string} [section]  a key of SECTIONS
 * @returns {{ text: string, bg: string, border: string, underline: string, marker: string }}
 */
function sectionAccent(section) {
	return SECTIONS.includes(section) ? (SECTION_ACCENTS[section] ?? PRIMARY_ACCENT) : PRIMARY_ACCENT;
}

/**
 * The accent classes of a main nav link (Navigation.js id); dashboard and settings keep the primary look
 *
 * @param   {string} [navId]
 * @returns {{ text: string, bg: string, border: string, underline: string, marker: string }}
 */
function navAccent(navId) {
	return sectionAccent(NAV_SECTIONS[navId]);
}

// the export and import kinds of the list pages (ImportExportButtons) and their sections
const KIND_SECTIONS = Object.freeze({
	proxy_hosts: "proxyHosts",
	redirection_hosts: "redirectionHosts",
	dead_hosts: "deadHosts",
	streams: "streams",
	access_lists: "accessLists",
	certificates: "certificates",
	dns_credentials: "dnsCredentials",
});

/** The section of an export kind (proxy_hosts -> proxyHosts); undefined for an unknown kind */
function kindSection(kind) {
	return KIND_SECTIONS[kind];
}

export { kindSection, NAV_SECTIONS, navAccent, PRIMARY_ACCENT, SECTION_ACCENTS, SECTIONS, sectionAccent };
