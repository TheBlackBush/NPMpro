import assert from "node:assert/strict";
import { it } from "node:test";
import { assertHostConfig, assertNoControlCharacters, isInsideWebroot, sameConfig } from "../lib/host-config-guard.js";

const admin = { isAdmin: true };
const user = { isAdmin: false };
const LUA = "location = /x { content_by_lua_block { ngx.say(1) } }";

const CONFIG_REFUSED = { status: 403, message_i18n: "error.advanced-config-admin-only" };
const PATH_REFUSED = { status: 400, message_i18n: "error.path-scheme-webroot" };

it("blank values are the same, anything else must match exactly", () => {
	assert.equal(sameConfig("", undefined), true);
	assert.equal(sameConfig("  \n", null), true);
	assert.equal(sameConfig(undefined, ""), true);
	assert.equal(sameConfig("a", "a"), true);
	assert.equal(sameConfig("a", "a "), false);
	assert.equal(sameConfig("", "a"), false);
	assert.equal(sameConfig("a", ""), false);
});

it("admins may set every free-form field on every host type", () => {
	assert.doesNotThrow(() =>
		assertHostConfig(admin, "proxy_host", {
			advanced_config: LUA,
			npmpro_location_config: LUA,
			locations: [{ path: "/a/", advanced_config: LUA, forward_scheme: "path", forward_host: "/" }],
			forward_scheme: "path",
			forward_host: "/data/npmpro/",
		}),
	);
	assert.doesNotThrow(() => assertHostConfig(admin, "redirection_host", { advanced_config: LUA }));
	assert.doesNotThrow(() => assertHostConfig(admin, "dead_host", { advanced_config: LUA }));
	assert.doesNotThrow(() => assertHostConfig(admin, "stream", { npmpro_advanced_config: LUA }));
});

it("non-admins cannot create a host with free-form config, but may send it empty", () => {
	assert.throws(() => assertHostConfig(user, "proxy_host", { advanced_config: LUA }), CONFIG_REFUSED);
	assert.throws(() => assertHostConfig(user, "proxy_host", { npmpro_location_config: "x" }), CONFIG_REFUSED);
	assert.throws(() => assertHostConfig(user, "redirection_host", { advanced_config: LUA }), CONFIG_REFUSED);
	assert.throws(() => assertHostConfig(user, "dead_host", { advanced_config: LUA }), CONFIG_REFUSED);
	assert.throws(() => assertHostConfig(user, "stream", { npmpro_advanced_config: LUA }), CONFIG_REFUSED);
	assert.doesNotThrow(() =>
		assertHostConfig(user, "proxy_host", { advanced_config: "", npmpro_location_config: "" }),
	);
	assert.doesNotThrow(() => assertHostConfig(user, "stream", { npmpro_advanced_config: " " }));
	assert.doesNotThrow(() => assertHostConfig(user, "dead_host", {}));
});

it("non-admins keep stored config when they send it unchanged or omit it, and cannot change or clear it", () => {
	const stored = { advanced_config: LUA, npmpro_location_config: "add_header X 1;" };
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { domain_names: ["a.test"] }, stored));
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { ...stored }, stored));
	assert.throws(() => assertHostConfig(user, "proxy_host", { advanced_config: `${LUA}\n` }, stored), CONFIG_REFUSED);
	assert.throws(() => assertHostConfig(user, "proxy_host", { npmpro_location_config: "" }, stored), CONFIG_REFUSED);
	assert.throws(() => assertHostConfig(user, "proxy_host", { advanced_config: "" }, stored), CONFIG_REFUSED);
	const storedStream = { npmpro_advanced_config: "proxy_timeout 1s;" };
	assert.doesNotThrow(() =>
		assertHostConfig(user, "stream", { npmpro_advanced_config: "proxy_timeout 1s;" }, storedStream),
	);
	assert.throws(
		() => assertHostConfig(user, "stream", { npmpro_advanced_config: LUA }, storedStream),
		CONFIG_REFUSED,
	);
	assert.throws(
		() => assertHostConfig(user, "redirection_host", { advanced_config: LUA }, { advanced_config: "" }),
		CONFIG_REFUSED,
	);
});

it("non-admin locations: new config refused, a matching stored location keeps its config", () => {
	assert.throws(
		() => assertHostConfig(user, "proxy_host", { locations: [{ path: "/a", advanced_config: LUA }] }),
		CONFIG_REFUSED,
	);
	const stored = { locations: [{ location_type: "", path: "/a", advanced_config: LUA }] };
	// unchanged
	assert.doesNotThrow(() =>
		assertHostConfig(
			user,
			"proxy_host",
			{ locations: [{ location_type: "", path: "/a", advanced_config: LUA }] },
			stored,
		),
	);
	// omitted: filled from the stored location
	const data = { locations: [{ location_type: "", path: "/a" }, { path: "/b" }] };
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", data, stored));
	assert.equal(data.locations[0].advanced_config, LUA);
	assert.equal(data.locations[1].advanced_config, "");
	// changed, or moved to another path
	assert.throws(
		() =>
			assertHostConfig(
				user,
				"proxy_host",
				{ locations: [{ path: "/a", advanced_config: "return 200;" }] },
				stored,
			),
		CONFIG_REFUSED,
	);
	assert.throws(
		() => assertHostConfig(user, "proxy_host", { locations: [{ path: "/b", advanced_config: LUA }] }, stored),
		CONFIG_REFUSED,
	);
	assert.throws(
		() =>
			assertHostConfig(
				user,
				"proxy_host",
				{ locations: [{ location_type: "~ ", path: "/a", advanced_config: LUA }] },
				stored,
			),
		CONFIG_REFUSED,
	);
});

it("webroot check normalises and refuses escapes and nginx syntax", () => {
	for (const ok of [
		"/var/www",
		"/var/www/",
		"/var/www/site",
		"/var/www/site/",
		"//var/www/x",
		"/var/www/./x",
		"/var/www//x",
	]) {
		assert.equal(isInsideWebroot(ok), true, ok);
	}
	for (const bad of [
		"/",
		"/data/npmpro/",
		"/var/www/../../data/npmpro/",
		"/var/www/..",
		"/var/www/x/../../etc",
		"/var/wwwx",
		"/var/www-data",
		"/var",
		"var/www/x",
		"",
		undefined,
		"/var/www/$arg_p",
		"/var/www/x;",
		"/var/www/x{",
		'/var/www/"x',
		"/var/www/x\\",
		"/var/www/#x",
		"/var/www/x\u0000",
	]) {
		assert.equal(isInsideWebroot(bad), false, String(bad));
	}
});

it("non-admin path scheme: only inside /var/www, unless the stored path is kept", () => {
	assert.throws(
		() => assertHostConfig(user, "proxy_host", { forward_scheme: "path", forward_host: "/data/npmpro/" }),
		PATH_REFUSED,
	);
	assert.throws(
		() => assertHostConfig(user, "proxy_host", { forward_scheme: "path", forward_host: "/" }),
		PATH_REFUSED,
	);
	assert.throws(
		() =>
			assertHostConfig(user, "proxy_host", {
				forward_scheme: "path",
				forward_host: "/var/www/../../data/npmpro/",
			}),
		PATH_REFUSED,
	);
	assert.doesNotThrow(() =>
		assertHostConfig(user, "proxy_host", { forward_scheme: "path", forward_host: "/var/www/site/" }),
	);
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { forward_scheme: "http", forward_host: "/data" }));

	const stored = { forward_scheme: "path", forward_host: "/srv/admin/", locations: [] };
	// unchanged admin path, also when the fields are omitted
	assert.doesNotThrow(() =>
		assertHostConfig(user, "proxy_host", { forward_scheme: "path", forward_host: "/srv/admin/" }, stored),
	);
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { domain_names: ["a.test"] }, stored));
	// changing the path or switching scheme to path with the stored host
	assert.throws(() => assertHostConfig(user, "proxy_host", { forward_host: "/srv/other/" }, stored), PATH_REFUSED);
	assert.throws(
		() =>
			assertHostConfig(
				user,
				"proxy_host",
				{ forward_scheme: "path" },
				{ forward_scheme: "http", forward_host: "/" },
			),
		PATH_REFUSED,
	);
});

it("non-admin path scheme on custom locations", () => {
	assert.throws(
		() =>
			assertHostConfig(user, "proxy_host", {
				locations: [{ path: "/f", forward_scheme: "path", forward_host: "/" }],
			}),
		PATH_REFUSED,
	);
	assert.doesNotThrow(() =>
		assertHostConfig(user, "proxy_host", {
			locations: [{ path: "/f/", forward_scheme: "path", forward_host: "/var/www/files/" }],
		}),
	);
	const stored = { locations: [{ location_type: "", path: "/f", forward_scheme: "path", forward_host: "/srv/" }] };
	assert.doesNotThrow(() =>
		assertHostConfig(
			user,
			"proxy_host",
			{ locations: [{ location_type: "", path: "/f", forward_scheme: "path", forward_host: "/srv/" }] },
			stored,
		),
	);
	assert.throws(
		() =>
			assertHostConfig(
				user,
				"proxy_host",
				{ locations: [{ location_type: "", path: "/g", forward_scheme: "path", forward_host: "/srv/" }] },
				stored,
			),
		PATH_REFUSED,
	);
});

it("an access without the isAdmin flag is treated as a non-admin", () => {
	assert.throws(() => assertHostConfig({}, "dead_host", { advanced_config: LUA }), CONFIG_REFUSED);
});

const ALIAS_REFUSED = { status: 400, message_i18n: "error.path-scheme-alias-prefix" };
const folderLocation = (path, location_type = "") => ({
	location_type,
	path,
	forward_scheme: "path",
	forward_host: "/var/www/a/",
});

it("prefix locations that serve a folder must end in a slash, for every user", () => {
	for (const type of ["", "^~ "]) {
		assert.throws(
			() => assertHostConfig(user, "proxy_host", { locations: [folderLocation("/x", type)] }),
			ALIAS_REFUSED,
		);
		assert.throws(
			() => assertHostConfig(admin, "proxy_host", { locations: [folderLocation("/x", type)] }),
			ALIAS_REFUSED,
		);
		assert.doesNotThrow(() => assertHostConfig(admin, "proxy_host", { locations: [folderLocation("/x/", type)] }));
		assert.throws(
			() =>
				assertHostConfig(user, "proxy_host", {
					locations: [{ ...folderLocation("/x", type), forward_host: "/var/www/" }],
				}),
			ALIAS_REFUSED,
		);
		assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { locations: [folderLocation("/x/", type)] }));
	}
	// regex and exact locations map the whole request to the alias, a file path (root) has no alias at all
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { locations: [folderLocation("/x", "= ")] }));
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { locations: [folderLocation("^/x", "~ ")] }));
	assert.doesNotThrow(() =>
		assertHostConfig(user, "proxy_host", {
			locations: [{ ...folderLocation("/x"), forward_host: "/var/www/a" }],
		}),
	);
	assert.doesNotThrow(() => assertHostConfig(admin, "proxy_host", { locations: [folderLocation("/x", "= ")] }));
});

it("non-admins may keep a stored folder location without the slash", () => {
	const stored = { locations: [folderLocation("/x")] };
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { locations: [folderLocation("/x")] }, stored));
	assert.throws(
		() =>
			assertHostConfig(
				user,
				"proxy_host",
				{ locations: [{ ...folderLocation("/x"), forward_host: "/var/www/b/" }] },
				stored,
			),
		ALIAS_REFUSED,
	);
});

it("admins may keep a stored folder location without the slash", () => {
	const stored = { locations: [folderLocation("/x")] };
	assert.doesNotThrow(() => assertHostConfig(admin, "proxy_host", { locations: [folderLocation("/x")] }, stored));
	assert.throws(
		() =>
			assertHostConfig(
				admin,
				"proxy_host",
				{ locations: [{ ...folderLocation("/x"), forward_host: "/var/www/b/" }] },
				stored,
			),
		ALIAS_REFUSED,
	);
});

it("refuses two custom locations with the same type and path, also for admins", () => {
	const twice = { locations: [{ path: "/api" }, { path: "/api" }] };
	assert.throws(() => assertHostConfig(admin, "proxy_host", twice), { status: 400 });
	assert.throws(() => assertHostConfig(user, "proxy_host", twice), { status: 400 });
	const differentType = { locations: [{ path: "/api" }, { location_type: "= ", path: "/api" }] };
	assert.doesNotThrow(() => assertHostConfig(admin, "proxy_host", differentType));
});

it("refuses non-ASCII characters in a non-admin path target", () => {
	for (const value of ["/var/www/sité/", "/var/www/a​b/", "/var/www/‮evil/"]) {
		assert.equal(isInsideWebroot(value), false, value);
	}
	assert.equal(isInsideWebroot("/var/www/site-2_x.y/"), true);
});

it("checks a location without a scheme as http, the scheme it is saved with", () => {
	const stored = { locations: [{ location_type: "", path: "/f/", forward_scheme: "path", forward_host: "/srv/" }] };
	// the payload drops the scheme: saved as http, so no path check applies
	assert.doesNotThrow(() =>
		assertHostConfig(user, "proxy_host", { locations: [{ path: "/f/", forward_host: "app" }] }, stored),
	);
});

const UNIX_REFUSED = { status: 400, message_i18n: "error.unix-upstream-admin-only" };
const REGEX_REFUSED = { status: 400, message_i18n: "error.regex-domain-admin-only" };

it("non-admins cannot forward to a unix socket, in any case or spacing; admins can", () => {
	for (const forward_host of ["unix:/run/npmpro.sock", "UNIX:/run/x.sock", " unix:/run/x.sock"]) {
		assert.throws(() => assertHostConfig(user, "proxy_host", { forward_host }), UNIX_REFUSED);
		assert.throws(
			() => assertHostConfig(user, "proxy_host", { locations: [{ path: "/a", forward_host }] }),
			UNIX_REFUSED,
		);
		assert.throws(() => assertHostConfig(user, "stream", { forwarding_host: forward_host }), UNIX_REFUSED);
		assert.throws(
			() => assertHostConfig(user, "redirection_host", { forward_domain_name: forward_host }),
			UNIX_REFUSED,
		);
		assert.doesNotThrow(() => assertHostConfig(admin, "proxy_host", { forward_host }));
	}
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", { forward_host: "unixhost.lan" }));
});

it("non-admins keep a stored unix socket, per location by type and path", () => {
	const stored = { forward_host: "unix:/run/a.sock", locations: [{ path: "/a", forward_host: "unix:/run/b.sock" }] };
	assert.doesNotThrow(() =>
		assertHostConfig(user, "proxy_host", { ...stored, locations: [...stored.locations] }, stored),
	);
	assert.throws(
		() => assertHostConfig(user, "proxy_host", { forward_host: "unix:/run/c.sock" }, stored),
		UNIX_REFUSED,
	);
	assert.throws(
		() =>
			assertHostConfig(
				user,
				"proxy_host",
				{ locations: [{ path: "/b", forward_host: "unix:/run/b.sock" }] },
				stored,
			),
		UNIX_REFUSED,
	);
});

it("non-admins cannot add a regular expression domain, keep a stored one; admins can", () => {
	for (const hostType of ["proxy_host", "redirection_host", "dead_host"]) {
		assert.throws(
			() => assertHostConfig(user, hostType, { domain_names: ["a.example.com", "~^b\\.example\\.com$"] }),
			REGEX_REFUSED,
		);
		assert.doesNotThrow(() => assertHostConfig(admin, hostType, { domain_names: ["~^b\\.example\\.com$"] }));
		const stored = { domain_names: ["~^b\\.example\\.com$"] };
		assert.doesNotThrow(() =>
			assertHostConfig(user, hostType, { domain_names: ["~^b\\.example\\.com$", "c.example.com"] }, stored),
		);
		assert.throws(
			() => assertHostConfig(user, hostType, { domain_names: ["~^d\\.example\\.com$"] }, stored),
			REGEX_REFUSED,
		);
	}
});

it("non-admin extra servers: unix: hosts refused unless a stored server of the owner has the host", () => {
	const stored = {
		npmpro_servers: [
			{ host: "a.lan" },
			{ host: "unix:/run/a.sock", port: 0 },
			{ host: "unix:/run/up.sock", port: 0 },
		],
	};
	const send = (npmpro_servers, current = stored) =>
		assertHostConfig(user, "proxy_host", { npmpro_servers }, current);
	assert.throws(() => send([{ host: "unix:/run/new.sock" }]), UNIX_REFUSED);
	// a $ server is refused for everyone by the server rules, so the guard gives no admin-only answer for it
	assert.doesNotThrow(() => send([{ host: "$other" }]));
	assert.doesNotThrow(() =>
		send([{ host: "unix:/run/a.sock" }, { host: "unix:/run/up.sock", port: 0 }, { host: "b.lan" }]),
	);
	assert.doesNotThrow(() => assertHostConfig(user, "proxy_host", {}, stored));
	assert.doesNotThrow(() =>
		assertHostConfig(admin, "proxy_host", { npmpro_servers: [{ host: "unix:/run/new.sock" }] }),
	);
	assert.throws(() => assertHostConfig(user, "proxy_host", { npmpro_servers: [{ host: "unix:/x" }] }), UNIX_REFUSED);
});

it("non-admin location servers are checked against the matched location only", () => {
	const stored = {
		locations: [
			{ path: "/a", npmpro_servers: [{ host: "unix:/run/a.sock" }] },
			{ path: "/b", npmpro_servers: [] },
		],
	};
	const send = (path) =>
		assertHostConfig(
			user,
			"proxy_host",
			{ locations: [{ path, npmpro_servers: [{ host: "unix:/run/a.sock" }] }] },
			stored,
		);
	assert.doesNotThrow(() => send("/a"));
	assert.throws(() => send("/b"), UNIX_REFUSED);
});

const CONTROL = "error.host-control-characters";
const BAD = "a\u0001b";
const location = (extra) => ({ path: "/x", forward_host: "app", ...extra });

const controlFields = [
	["proxy_host", "domain_names", { domain_names: ["a.test", BAD] }],
	["redirection_host", "domain_names", { domain_names: [BAD] }],
	["dead_host", "domain_names", { domain_names: [BAD] }],
	["proxy_host", "forward_host", { forward_host: BAD }],
	["stream", "forwarding_host", { forwarding_host: BAD }],
	["redirection_host", "forward_domain_name", { forward_domain_name: BAD }],
	["proxy_host", "npmpro_servers", { npmpro_servers: [{ host: "ok" }, { host: BAD }] }],
	["stream", "npmpro_servers", { npmpro_servers: [{ host: BAD }] }],
	["proxy_host", "npmpro_auth_request_upstream", { npmpro_auth_request_upstream: BAD }],
	["proxy_host", "locations[0].path", { locations: [location({ path: BAD })] }],
	["proxy_host", "locations[0].forward_host", { locations: [location({ forward_host: BAD })] }],
	["proxy_host", "locations[0].npmpro_servers", { locations: [location({ npmpro_servers: [{ host: BAD }] })] }],
	[
		"proxy_host",
		"locations[0].npmpro_auth_request_upstream",
		{ locations: [location({ npmpro_auth_request_upstream: BAD })] },
	],
];

it("refuses a control character in every address field, from administrators too, and keeps a stored value", () => {
	for (const [hostType, field, data] of controlFields) {
		for (const access of [admin, user]) {
			assert.throws(
				() => assertHostConfig(access, hostType, structuredClone(data)),
				(error) => {
					assert.equal(error.status, 400, field);
					assert.equal(error.message_i18n, CONTROL, field);
					assert.deepEqual(error.message_values, { value: "a\u2401b" }, field);
					assert.equal(error.field, field);
					assert.equal(
						error.message,
						`${field} contains an invisible control character: "a\u2401b". Delete the value and type it again.`,
					);
					return true;
				},
				field,
			);
		}
		assert.doesNotThrow(
			() => assertHostConfig(user, hostType, structuredClone(data), structuredClone(data)),
			field,
		);
	}
});

it("shows every control character as a visible sign", () => {
	assert.throws(() => assertNoControlCharacters({ forward_host: "\u0000\u001f\u007f\u0085\u009f" }), {
		message_values: { value: "\u2400\u241f\u2421\ufffd\ufffd" },
	});
});

it("keeps one of several stored values while a new one is refused, and only in the same field", () => {
	const stored = { domain_names: [BAD, "b.test"], forward_host: "c\u0002d" };
	assert.doesNotThrow(() => assertHostConfig(admin, "proxy_host", { domain_names: [BAD, "new.test"] }, stored));
	assert.throws(() => assertHostConfig(admin, "proxy_host", { domain_names: [BAD, "e\u0003f"] }, stored), {
		message_values: { value: "e\u2403f" },
	});
	assert.throws(() => assertHostConfig(admin, "proxy_host", { forward_host: BAD }, stored), {
		message_i18n: CONTROL,
	});
});

it("keeps a stored location value when the type or the order of the location changes", () => {
	const stored = { locations: [location({ path: "/a" }), location({ location_type: "", path: BAD })] };
	assert.doesNotThrow(() =>
		assertHostConfig(
			admin,
			"proxy_host",
			{ locations: [location({ location_type: "~ ", path: BAD }), location({ path: "/a" })] },
			stored,
		),
	);
	assert.throws(
		() => assertHostConfig(admin, "proxy_host", { locations: [location({ forward_host: BAD })] }, stored),
		{ message_i18n: CONTROL },
	);
});

it("ignores values that are not text, and accepts Unicode domain names", () => {
	assert.doesNotThrow(() =>
		assertNoControlCharacters({
			domain_names: [1, null, "b\u00fccher.example", "\u05d3\u05d5\u05d2\u05de\u05d4.test", "\u4f8b\u3048.jp"],
			forward_host: 5,
			npmpro_servers: "x",
			locations: [null, { path: 3, npmpro_servers: [null] }],
		}),
	);
	assert.doesNotThrow(() => assertNoControlCharacters({ domain_names: "a.test", locations: "x" }));
});

const VARIABLE_REFUSED = { status: 400, message_i18n: "error.redirect-variable-admin-only" };

it("a variable in the redirect target is for administrators, a stored value stays", () => {
	const data = { forward_domain_name: "$host.example.com" };
	assert.throws(() => assertHostConfig(user, "redirection_host", { ...data }), VARIABLE_REFUSED);
	assert.doesNotThrow(() => assertHostConfig(admin, "redirection_host", { ...data }));
	assert.doesNotThrow(() => assertHostConfig(user, "redirection_host", { ...data }, data));
	assert.throws(
		() => assertHostConfig(user, "redirection_host", { forward_domain_name: "a.$host" }, data),
		VARIABLE_REFUSED,
	);
	assert.doesNotThrow(() => assertHostConfig(user, "redirection_host", {}, data));
});
