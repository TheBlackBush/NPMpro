import { lbResetByScheme } from "./UpstreamServers.js";

/**
 * Returns the translation id explaining why a proxy option is unavailable for the forward scheme,
 * or null if the option can be used. Matches the disabled state of the option toggles.
 */
const getOptionHintId = (option, scheme) => {
	switch (option) {
		case "npmproProxyRequestBuffering":
		case "npmproProxyResponseBuffering":
			return ["http", "https"].includes(scheme) ? null : "host.flags.hint.http-only";
		case "npmproUpstreamCompression":
			return ["path", "empty"].includes(scheme) ? "host.flags.hint.not-path" : null;
		case "npmproFancyindex":
			return scheme === "path" ? null : "host.flags.hint.path-only";
		default:
			return null;
	}
};

const schemeDependentOptions = [
	"npmproProxyRequestBuffering",
	"npmproProxyResponseBuffering",
	"npmproUpstreamCompression",
	"npmproFancyindex",
];

const RESPONSE_BUFFERING = "npmproProxyResponseBuffering";
const BOT_DETECTION = "npmproCrowdsecBotDetectionOff";

// the response buffering modes in the select's order (the API's); the first is the default, nginx's own behaviour
const RESPONSE_BUFFERING_MODES = Object.freeze([
	{
		value: "on_auto",
		labelId: "host.flags.response-buffering.on-auto",
		hintId: "host.flags.hint.response-buffering.on-auto",
	},
	{
		value: "on_forced",
		labelId: "host.flags.response-buffering.on-forced",
		hintId: "host.flags.hint.response-buffering.on-forced",
	},
	{
		value: "ram_only_auto",
		labelId: "host.flags.response-buffering.ram-only-auto",
		hintId: "host.flags.hint.response-buffering.ram-only-auto",
	},
	{
		value: "ram_only_forced",
		labelId: "host.flags.response-buffering.ram-only-forced",
		hintId: "host.flags.hint.response-buffering.ram-only-forced",
	},
	{
		value: "off_auto",
		labelId: "host.flags.response-buffering.off-auto",
		hintId: "host.flags.hint.response-buffering.off-auto",
	},
	{
		value: "off_forced",
		labelId: "host.flags.response-buffering.off-forced",
		hintId: "host.flags.hint.response-buffering.off-forced",
	},
]);

// what a scheme that cannot use an option sets it to
const resetValue = (option) => (option === RESPONSE_BUFFERING ? RESPONSE_BUFFERING_MODES[0].value : false);

// whether an option holds something a scheme change would turn off (a mode counts away from its default)
const isOptionSet = (option, value) => Boolean(value) && value !== resetValue(option);

/**
 * Returns the enabled options that a change to the forward scheme switches off
 */
const getOptionsResetByScheme = (values, scheme) => {
	const options =
		scheme === "empty"
			? []
			: schemeDependentOptions.filter(
					(option) => isOptionSet(option, values[option]) && getOptionHintId(option, scheme),
				);
	return Object.keys(lbResetByScheme(values, scheme)).length > 0 ? [...options, "npmproServers"] : options;
};

/**
 * The fields a change of a proxy option sets, on a proxy host or a custom location: a scheme (not "empty") sets the
 * options it cannot use back to their default, CrowdSec AppSec off turns request buffering off and request buffering
 * on turns AppSec on, no auth request empties its upstream
 *
 * @param   {string} name   the changed field
 * @param   {*}      value
 * @returns {Object} name -> value, the changed field first
 */
const proxyOptionChanges = (name, value) => {
	const changes = { [name]: value };
	if (name === "forwardScheme" && value !== "empty") {
		for (const option of schemeDependentOptions) {
			if (getOptionHintId(option, value)) changes[option] = resetValue(option);
		}
	}
	if (name === "npmproCrowdsecAppsec" && value === false) changes.npmproProxyRequestBuffering = false;
	if (name === "npmproProxyRequestBuffering" && value === true) changes.npmproCrowdsecAppsec = true;
	if (name === "npmproAuthRequest" && !hasOwnUpstream(value)) changes.npmproAuthRequestUpstream = "";
	return changes;
};

// the forward schemes of a proxy host and of a custom location, in the select's order (labelId: a translated label)
const FORWARD_SCHEME_OPTIONS = Object.freeze([
	{ value: "http", label: "http://" },
	{ value: "https", label: "https://" },
	{ value: "path", labelId: "host.forward-scheme.path" },
	{ value: "empty", labelId: "host.forward-scheme.empty" },
	{ value: "grpc", label: "grpc://" },
	{ value: "grpcs", label: "grpcs://" },
]);

const X_FRAME_OPTIONS = Object.freeze(["SAMEORIGIN", "DENY", "none", "upstream"]);

// the location's own choice to use the host's Auth Request and upstream (backend value "global")
const SAME_AS_HOST = Object.freeze({ value: "global", labelId: "host.auth-request.global" });

const AUTH_REQUEST_OPTIONS = Object.freeze([
	{ value: "none", label: "none" },
	{ value: "anubis", label: "anubis" },
	{ value: "tinyauth", label: "tinyauth" },
	{ value: "oauth2proxy", label: "oauth2proxy" },
	{ value: "voidauth", label: "voidauth" },
	{ value: "authelia", label: "authelia (modern)" },
	{ value: "authentik", label: "authentik" },
	{ value: "authentik-send-basic-auth", label: "authentik-send-basic-auth" },
]);

/**
 * The Auth Request choices: a custom location offers Same as host first
 *
 * @param   {Object}  options
 * @param   {boolean} options.location  the choices of a custom location
 * @returns {Object[]} { value, label | labelId }
 */
const authRequestOptions = ({ location }) =>
	location ? [SAME_AS_HOST, ...AUTH_REQUEST_OPTIONS] : AUTH_REQUEST_OPTIONS;

/**
 * Whether the value has an upstream field of its own (not none, not Same as host)
 *
 * @param   {string} value
 * @returns {boolean}
 */
const hasOwnUpstream = (value) => !["none", "global"].includes(value ?? "none");

/**
 * The Auth Request that applies to a row: Same as host takes the host's
 *
 * @param   {string} hostValue  the host's Auth Request
 * @param   {string} rowValue   the row's Auth Request
 * @returns {string}
 */
const effectiveAuthRequest = (hostValue, rowValue) =>
	rowValue === "global" ? (hostValue ?? "none") : (rowValue ?? "none");

// the option switches in the order they show, with their labels
const OPTION_SWITCHES = [
	["npmproNoindex", "host.flags.send-noindex"],
	["npmproCrowdsecAppsec", "host.flags.disable-crowdsec-appsec"],
	[BOT_DETECTION, "host.flags.disable-bot-detection"],
	["npmproProxyRequestBuffering", "host.flags.disable-request-buffering"],
	["npmproUpstreamCompression", "host.flags.upstream-compression"],
	["npmproFancyindex", "host.flags.fancyindex"],
];

/**
 * The option switches of a proxy host or of a custom location (ProxyOptionsFields): each with its label, its hints
 * (what it is linked to, why it is ruled out) and whether something rules it out: the scheme, or for bot detection
 * AppSec turned off, which leaves nothing to turn off (the stored value stays), or a CrowdSec without the rule the
 * switch needs. A switch that is on already can still be turned off then.
 *
 * @param   {Object}  values  forwardScheme, npmproProxyRequestBuffering, npmproCrowdsecAppsec and
 *                            npmproCrowdsecBotDetectionOff of the host or row, and ruleMissing: CrowdSec is known not
 *                            to have the rule
 * @returns {{ name: string, labelId: string, hintIds: string[], disabled: boolean }[]}
 */
const proxyOptionRows = (values) =>
	OPTION_SWITCHES.map(([name, labelId]) => {
		const schemeHintId = getOptionHintId(name, values.forwardScheme);
		const hintIds = [];
		if (name === "npmproCrowdsecAppsec" && values.npmproProxyRequestBuffering) {
			hintIds.push("host.flags.hint.appsec-request-buffering");
		}
		if (name === "npmproProxyRequestBuffering") hintIds.push("host.flags.hint.request-buffering-appsec");
		const appsecOff = name === BOT_DETECTION && Boolean(values.npmproCrowdsecAppsec);
		if (name === BOT_DETECTION) {
			hintIds.push(appsecOff ? "host.flags.hint.bot-detection-appsec-off" : "host.flags.hint.bot-detection");
		}
		if (schemeHintId) hintIds.push(schemeHintId);
		const needsRule = name === BOT_DETECTION && Boolean(values.ruleMissing) && !values[BOT_DETECTION];
		return { name, labelId, hintIds, disabled: appsecOff || needsRule || schemeHintId !== null };
	});

/**
 * Whether the window asks CrowdSec if it has the rule the bot detection switch needs: only an administrator may ask,
 * and with AppSec off for the host or row the switch has nothing to turn off
 *
 * @param   {Object}  values  npmproCrowdsecAppsec of the host or row
 * @param   {boolean|undefined} isAdmin
 * @returns {boolean}
 */
const asksBotDetectionRule = (values, isAdmin) => isAdmin === true && !values.npmproCrowdsecAppsec;

/**
 * The response buffering select of a proxy host or of a custom location (ProxyOptionsFields): the hint of the chosen
 * mode, or why the scheme rules it out (then it is disabled)
 *
 * @param   {Object}  values  forwardScheme and npmproProxyResponseBuffering of the host or the row
 * @returns {{ name: string, labelId: string, hintIds: string[], disabled: boolean }}
 */
const responseBufferingField = (values) => {
	const schemeHintId = getOptionHintId(RESPONSE_BUFFERING, values.forwardScheme);
	const mode = RESPONSE_BUFFERING_MODES.find((entry) => entry.value === values[RESPONSE_BUFFERING]);
	return {
		name: RESPONSE_BUFFERING,
		labelId: "host.flags.response-buffering",
		hintIds: schemeHintId ? [schemeHintId] : [mode?.hintId].filter(Boolean),
		disabled: schemeHintId !== null,
	};
};

/**
 * A field of the proxy options under a row's path ("locations.2" -> locations.2.forwardScheme), or of the host
 *
 * @param   {string} base   the row's path, "" for the host
 * @param   {string} field
 * @returns {string}
 */
const optionField = (base, field) => (base ? `${base}.${field}` : field);

/**
 * The id of a proxy options control: the field, with the row's key for a custom location (forwardScheme-<key>)
 *
 * @param   {string} field
 * @param   {string} [suffix]  the row's key, "" for the host
 * @returns {string}
 */
const optionId = (field, suffix = "") => (suffix ? `${field}-${suffix}` : field);

export {
	AUTH_REQUEST_OPTIONS,
	asksBotDetectionRule,
	authRequestOptions,
	effectiveAuthRequest,
	FORWARD_SCHEME_OPTIONS,
	getOptionHintId,
	getOptionsResetByScheme,
	hasOwnUpstream,
	optionField,
	optionId,
	proxyOptionChanges,
	proxyOptionRows,
	RESPONSE_BUFFERING_MODES,
	responseBufferingField,
	X_FRAME_OPTIONS,
};
