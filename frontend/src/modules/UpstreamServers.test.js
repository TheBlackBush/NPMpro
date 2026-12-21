import assert from "node:assert/strict";
import it from "node:test";
import { createIntl } from "react-intl";
import en from "../../translations/ui/en.json" with { type: "json" };
import {
	clonedServers,
	firstServerDefaults,
	firstServerReset,
	HASH_KEYS,
	HTTP_METHODS,
	LB_FIELDS,
	lbDefaults,
	lbPayload,
	lbResetByPort,
	lbResetByScheme,
	lbResetWithoutServers,
	MAX_EXTRA_SERVERS,
	newServer,
	STREAM_METHODS,
	serverBadges,
	serverErrors,
	serversBlocked,
	serversSearchText,
} from "./UpstreamServers.js";
import { createValidations } from "./ValidationRules.js";

const rules = createValidations(createIntl({ locale: "en", messages: en }));
const text = (id, values) => rules.message(id, values);

const base = (extra = {}) => ({
	forwardScheme: "http",
	forwardHost: "app.lan",
	forwardPort: "80",
	...lbDefaults(),
	...extra,
});
const row = (extra = {}) => ({ ...newServer(), host: "b.lan", ...extra });
const stream = (extra = {}) => ({ forwardingHost: "app.lan", forwardingPort: "22", ...lbDefaults(), ...extra });

it("the lists and fields", () => {
	assert.equal(MAX_EXTRA_SERVERS, 31);
	assert.equal(HTTP_METHODS.length, 5);
	assert.equal(STREAM_METHODS.length, 4);
	assert.equal(HASH_KEYS.length, 3);
	assert.equal(LB_FIELDS.length, 8);
	for (const entry of [...HTTP_METHODS, ...STREAM_METHODS, ...HASH_KEYS]) assert.ok(en[entry.labelId], entry.labelId);
});

it("lbDefaults turns the API data into form values", () => {
	const values = lbDefaults({
		npmproServers: [
			{ host: "b.lan", port: 8080, weight: 3, maxFails: 2, failTimeout: 30, backup: true, down: false },
			{ host: "unix:/s.sock", port: 0 },
		],
		npmproLbMethod: "hash",
		npmproLbHashKey: "$request_uri",
		npmproLbWeight: 5,
		npmproLbBackup: true,
	});
	assert.deepEqual(values.npmproServers[0], {
		host: "b.lan",
		port: "8080",
		weight: "3",
		maxFails: "2",
		failTimeout: "30",
		backup: true,
		down: false,
	});
	assert.deepEqual(values.npmproServers[1], { ...newServer(), host: "unix:/s.sock" });
	assert.equal(values.npmproLbMethod, "hash");
	assert.equal(values.npmproLbHashKey, "$request_uri");
	// the options are text, as the fields write them: typing the stored value again leaves the form unchanged
	assert.equal(values.npmproLbWeight, "5");
	assert.equal(values.npmproLbMaxFails, "1");
	assert.equal(values.npmproLbBackup, true);
	assert.equal(lbDefaults({ npmproLbMaxFails: 0 }).npmproLbMaxFails, "0");
	assert.deepEqual(lbDefaults(), {
		npmproServers: [],
		npmproLbMethod: "round_robin",
		npmproLbHashKey: "",
		...firstServerDefaults(),
	});
	assert.deepEqual(firstServerDefaults(), {
		npmproLbWeight: "1",
		npmproLbMaxFails: "1",
		npmproLbFailTimeout: "10",
		npmproLbBackup: false,
		npmproLbDown: false,
	});
	assert.deepEqual(newServer(), {
		host: "",
		port: "",
		weight: "1",
		maxFails: "1",
		failTimeout: "10",
		backup: false,
		down: false,
	});
});

it("lbPayload sends numbers and the hash key only for hash", () => {
	const values = {
		...lbDefaults(),
		npmproServers: [
			{ host: " b.lan ", port: "8080", weight: "3", maxFails: "2", failTimeout: "30", backup: true, down: false },
		],
		npmproLbMethod: "least_conn",
		npmproLbHashKey: "$request_uri",
		npmproLbWeight: "2",
		npmproLbMaxFails: "0",
		npmproLbFailTimeout: "5",
		npmproLbBackup: false,
		npmproLbDown: true,
	};
	const payload = lbPayload(values);
	assert.deepEqual(payload.npmproServers, [
		{ host: "b.lan", port: 8080, weight: 3, maxFails: 2, failTimeout: 30, backup: true, down: false },
	]);
	assert.equal(payload.npmproLbHashKey, "");
	assert.equal(payload.npmproLbWeight, 2);
	assert.equal(payload.npmproLbMaxFails, 0);
	assert.equal(payload.npmproLbFailTimeout, 5);
	assert.equal(payload.npmproLbDown, true);
	assert.equal(lbPayload({ ...values, npmproLbMethod: "hash" }).npmproLbHashKey, "$request_uri");
	assert.equal(lbPayload({ ...values, npmproLbMethod: "hash", npmproLbHashKey: undefined }).npmproLbHashKey, "");
	assert.equal(lbPayload({ ...values, npmproLbMethod: "hash" }, "stream").npmproLbHashKey, "$remote_addr");
	assert.equal(lbPayload({ ...values, npmproServers: [{ host: "u", port: "" }] }).npmproServers[0].port, 0);
	const bare = lbPayload({ npmproLbWeight: 1 });
	assert.deepEqual(bare.npmproServers, []);
	assert.equal(bare.npmproLbMethod, "round_robin");
	assert.equal(lbPayload({ npmproServers: [{}] }).npmproServers[0].host, "");
	// the form's text options go out as numbers
	assert.deepEqual(lbPayload(lbDefaults({ npmproServers: [{ host: "b.lan", weight: 4 }] })).npmproServers[0], {
		host: "b.lan",
		port: 0,
		weight: 4,
		maxFails: 1,
		failTimeout: 10,
		backup: false,
		down: false,
	});
	assert.equal(lbPayload(lbDefaults()).npmproLbFailTimeout, 10);
});

it("serversBlocked", () => {
	assert.equal(serversBlocked({ scheme: "path", host: "/var/www", port: "" }), "scheme");
	assert.equal(serversBlocked({ scheme: "empty", host: "", port: "" }), "scheme");
	assert.equal(serversBlocked({ scheme: "http", host: "cu_x", port: "80" }), "custom");
	assert.equal(serversBlocked({ scheme: "http", host: "$host", port: "80" }), "variable");
	assert.equal(serversBlocked({ host: "a", port: "$server_port" }, "stream"), "server-port");
	assert.equal(serversBlocked({ host: "$h", port: "$server_port" }, "stream"), "server-port");
	assert.equal(serversBlocked({ host: "a", port: " $server_port " }, "stream"), "server-port");
	assert.equal(serversBlocked({ host: "cu_x", port: "1" }, "stream"), "custom");
	assert.equal(serversBlocked({ scheme: "grpcs", host: "a", port: "1" }), null);
	assert.equal(serversBlocked({ host: "a" }), null);
	assert.equal(serversBlocked({ host: undefined, port: "1" }, "stream"), null);
	assert.equal(serversBlocked({ scheme: "path", host: "a", port: "1" }, "stream"), null);
});

it("serverBadges shows only what differs from the defaults", () => {
	assert.deepEqual(serverBadges(newServer()), []);
	assert.deepEqual(serverBadges({ ...newServer(), weight: 3, backup: true }), [
		{ id: "upstream.badge.weight", values: { weight: 3 } },
		{ id: "upstream.badge.backup", values: {} },
	]);
	assert.deepEqual(serverBadges({ ...newServer(), maxFails: 0, failTimeout: 30, down: true }), [
		{ id: "upstream.badge.max-fails", values: { count: 0 } },
		{ id: "upstream.badge.fail-timeout", values: { seconds: 30 } },
		{ id: "upstream.badge.down", values: {} },
	]);
});

it("serverErrors: a clean group has none", () => {
	assert.equal(serverErrors(rules, base()), undefined);
	const group = base({
		npmproServers: [
			row(),
			row({ host: "[::1]", port: "81" }),
			row({ host: "unix:/s.sock" }),
			row({ host: "10.0.0.1", backup: true }),
		],
		npmproLbMethod: "hash",
		npmproLbHashKey: "$http_host",
	});
	assert.equal(serverErrors(rules, { ...group, npmproServers: group.npmproServers.slice(0, 3) }), undefined);
	assert.equal(serverErrors(rules, base({ npmproLbMethod: "least_conn" }), "http"), undefined);
});

it("serverErrors: a row's host and port", () => {
	const required = serverErrors(rules, base({ npmproServers: [row({ host: " " }), row()] }));
	assert.deepEqual(required.npmproServers, [{ host: text("error.required") }, undefined]);
	for (const host of [
		"a b",
		"cu_x",
		"a$b",
		"a/b",
		"[nope]",
		"[1:2:3:4:5:6:7:8:9]",
		"[:::::]",
		"[",
		"unix:rel",
		"unix:/a;b",
		"a:80",
	]) {
		const errors = serverErrors(rules, base({ npmproServers: [row({ host })] }));
		assert.equal(errors.npmproServers[0].host, text("error.upstream.server-host"), host);
	}
	const ports = ["65536", "x", "1.5", "-1"].map((port) =>
		serverErrors(rules, base({ npmproServers: [row({ port })] })),
	);
	for (const errors of ports)
		assert.equal(errors.npmproServers[0].port, text("error.number-range", { min: 1, max: 65535 }));
	assert.equal(
		serverErrors(rules, base({ npmproServers: [row({ port: "" }), row({ host: "c.lan", port: "65535" })] })),
		undefined,
	);
	// a typed 0 is no port, as the backend takes it
	assert.equal(serverErrors(rules, base({ npmproServers: [row({ port: "0" })] })), undefined);
	assert.equal(serverErrors(rules, base({ npmproServers: [row({ host: "unix:/s.sock", port: " 0 " })] })), undefined);
	const unix = serverErrors(rules, base({ npmproServers: [row({ host: "unix:/s.sock", port: "80" })] }));
	assert.equal(unix.npmproServers[0].port, text("error.upstream.server-host"));
});

it("serverErrors: a stream server needs a port, the first one too in a group", () => {
	const portError = text("error.upstream.stream-port");
	const extras = serverErrors(
		rules,
		stream({
			npmproServers: [row({ port: "" }), row({ host: "c.lan", port: " 0 " }), row({ host: "unix:/s.sock" })],
		}),
		"stream",
	);
	assert.deepEqual(extras.npmproServers, [{ port: portError }, { port: portError }, undefined]);
	assert.equal(extras.forwardingPort, undefined);
	for (const group of [
		{ npmproServers: [row({ port: "23" })] },
		{ npmproLbMethod: "least_conn" },
		{ npmproLbWeight: "2" },
		{ npmproLbDown: true, npmproServers: [row({ port: "23" })] },
	]) {
		const errors = serverErrors(rules, stream({ forwardingPort: " ", ...group }), "stream");
		assert.equal(errors.forwardingPort, portError, JSON.stringify(group));
	}
	// one plain server, a socket and a blocked stream take no port rule; HTTP keeps an empty port as none
	assert.equal(serverErrors(rules, stream({ forwardingPort: "" }), "stream"), undefined);
	assert.equal(
		serverErrors(
			rules,
			stream({ forwardingHost: "unix:/a.sock", forwardingPort: "", npmproServers: [row({ port: "23" })] }),
			"stream",
		),
		undefined,
	);
	assert.equal(serverErrors(rules, stream({ forwardingPort: "$server_port" }), "stream"), undefined);
	assert.equal(serverErrors(rules, base({ forwardPort: "", npmproServers: [row({ port: "" })] })), undefined);
});

it("serverErrors: the 32nd server and the options", () => {
	const many = Array.from({ length: 32 }, (_, index) => row({ host: `h${index}.lan` }));
	const errors = serverErrors(rules, base({ npmproServers: many }));
	assert.equal(errors.npmproServers[31].host, text("error.upstream.too-many"));
	assert.equal(errors.npmproServers[30], undefined);
	const options = serverErrors(
		rules,
		base({
			npmproServers: [
				row({ weight: 0, maxFails: 101, failTimeout: "" }),
				row({ host: "c.lan", weight: "1.5", maxFails: "x", failTimeout: 3601 }),
			],
			npmproLbWeight: 101,
			npmproLbMaxFails: -1,
			npmproLbFailTimeout: 0,
		}),
	);
	assert.deepEqual(options.npmproServers[0], {
		weight: text("error.number-range", { min: 1, max: 100 }),
		maxFails: text("error.number-range", { min: 0, max: 100 }),
		failTimeout: text("error.number-range", { min: 1, max: 3600 }),
	});
	assert.equal(options.npmproServers[1].weight, text("error.number-range", { min: 1, max: 100 }));
	assert.equal(options.npmproServers[1].maxFails, text("error.number-range", { min: 0, max: 100 }));
	assert.equal(options.npmproServers[1].failTimeout, text("error.number-range", { min: 1, max: 3600 }));
	assert.equal(options.npmproLbWeight, text("error.number-range", { min: 1, max: 100 }));
	assert.equal(options.npmproLbMaxFails, text("error.number-range", { min: 0, max: 100 }));
	assert.equal(options.npmproLbFailTimeout, text("error.number-range", { min: 1, max: 3600 }));
});

it("serverErrors: method, hash key, backup and active servers", () => {
	assert.equal(
		serverErrors(rules, base({ npmproLbMethod: "ip_hash" }), "stream").npmproLbMethod,
		text("error.upstream.method"),
	);
	assert.equal(serverErrors(rules, base({ npmproLbMethod: "weird" })).npmproLbMethod, text("error.upstream.method"));
	assert.equal(
		serverErrors(rules, base({ npmproLbMethod: "hash" })).npmproLbHashKey,
		text("error.upstream.hash-key-required"),
	);
	assert.equal(serverErrors(rules, stream({ npmproLbMethod: "hash" }), "stream"), undefined);
	for (const method of ["ip_hash", "hash", "random_two"]) {
		const errors = serverErrors(
			rules,
			base({ npmproLbMethod: method, npmproLbHashKey: "$http_host", npmproServers: [row({ backup: true })] }),
		);
		assert.equal(errors.npmproLbMethod, text("error.upstream.backup-method"), method);
	}
	assert.equal(
		serverErrors(rules, base({ npmproLbBackup: true, npmproLbMethod: "hash", npmproLbHashKey: "$http_host" }))
			.npmproLbMethod,
		text("error.upstream.backup-method"),
	);
	assert.equal(
		serverErrors(rules, base({ npmproLbDown: true, npmproServers: [row({ backup: true })] })).npmproLbMethod,
		text("error.upstream.no-active-server"),
	);
	assert.equal(serverErrors(rules, base({ npmproLbDown: true, npmproServers: [row()] })), undefined);
	// the first server alone: the message sits on the switch that turned it off (its notes under the forward row)
	assert.deepEqual(serverErrors(rules, base({ npmproLbDown: true })), {
		npmproLbDown: text("error.upstream.no-active-server"),
	});
	assert.deepEqual(serverErrors(rules, base({ npmproLbBackup: true })), {
		npmproLbBackup: text("error.upstream.no-active-server"),
	});
	assert.deepEqual(serverErrors(rules, base({ npmproLbBackup: true, npmproLbDown: true })), {
		npmproLbDown: text("error.upstream.no-active-server"),
	});
	// the same in a location row (the same fields under the row)
	assert.deepEqual(
		serverErrors(rules, { ...lbDefaults(), forwardScheme: "http", forwardHost: "10.0.1.5", npmproLbDown: true }),
		{ npmproLbDown: text("error.upstream.no-active-server") },
	);
	// a method left on one server keeps its own message there
	assert.deepEqual(serverErrors(rules, base({ npmproLbBackup: true, npmproLbMethod: "ip_hash" })), {
		npmproLbMethod: text("error.upstream.backup-method"),
	});
});

it("serverErrors: a duplicate lands on the later row", () => {
	const errors = serverErrors(
		rules,
		base({
			forwardHost: "App.lan/api",
			forwardPort: "80",
			npmproServers: [
				row({ host: "b.lan", port: "81" }),
				row({ host: "B.LAN", port: "81" }),
				row({ host: "app.lan", port: "80" }),
				row({ host: "b.lan" }),
			],
		}),
	);
	assert.deepEqual(errors.npmproServers, [
		undefined,
		{ host: text("error.upstream.duplicate-server", { server: "B.LAN:81" }) },
		{ host: text("error.upstream.duplicate-server", { server: "app.lan:80" }) },
		undefined,
	]);
	const noPort = serverErrors(rules, base({ npmproServers: [row({ host: "app.lan", port: "" })] }));
	assert.equal(noPort, undefined);
	const same = serverErrors(rules, base({ forwardPort: "", npmproServers: [row({ host: "app.lan" })] }));
	assert.equal(same.npmproServers[0].host, text("error.upstream.duplicate-server", { server: "app.lan" }));
	const socket = serverErrors(
		rules,
		base({ forwardHost: "unix:/s.sock", forwardPort: "", npmproServers: [row({ host: "unix:/s.sock" })] }),
	);
	assert.equal(socket.npmproServers[0].host, text("error.upstream.duplicate-server", { server: "unix:/s.sock" }));
});

it("serverErrors: an owner that cannot take servers", () => {
	const custom = serverErrors(rules, base({ forwardHost: "cu_up", npmproServers: [row(), row({ host: "c.lan" })] }));
	assert.deepEqual(custom.npmproServers, [{ host: text("error.upstream.custom-upstream") }, undefined]);
	const variable = serverErrors(rules, base({ forwardHost: "$host", npmproServers: [row()] }));
	assert.equal(variable.npmproServers[0].host, text("error.upstream.variable-host"));
	const scheme = serverErrors(rules, base({ forwardScheme: "path", npmproServers: [row()] }));
	assert.equal(scheme.npmproServers[0].host, text("error.upstream.not-for-scheme"));
	const port = serverErrors(
		rules,
		{ ...base(), forwardingHost: "a", forwardingPort: "$server_port", npmproServers: [row()] },
		"stream",
	);
	assert.equal(port.npmproServers[0].host, text("error.upstream.server-port-variable"));
	const options = serverErrors(
		rules,
		base({ forwardHost: "cu_up", npmproLbMethod: "least_conn", npmproLbWeight: 2, npmproLbBackup: true }),
	);
	assert.equal(options.npmproLbMethod, text("error.upstream.custom-upstream"));
	assert.equal(options.npmproLbWeight, text("error.upstream.custom-upstream"));
	assert.equal(options.npmproLbBackup, text("error.upstream.custom-upstream"));
	assert.equal(options.npmproLbMaxFails, undefined);
	assert.equal(serverErrors(rules, base({ forwardHost: "cu_up" })), undefined);
});

it("serversSearchText", () => {
	const rowData = {
		npmproServers: [{ host: "b.lan" }, { host: "c.lan" }],
		locations: [{ npmproServers: [{ host: "d.lan" }] }, {}],
	};
	assert.equal(serversSearchText(rowData), "b.lan c.lan d.lan");
	assert.equal(serversSearchText({}), "");
	assert.equal(serversSearchText({ locations: [] }), "");
});

it("clonedServers drops admin-only hosts for a non-admin", () => {
	const servers = [{ host: "unix:/x" }, { host: " UNIX:/y" }, { host: "a$b" }, { host: "ok.lan" }];
	assert.deepEqual(clonedServers(servers, { dropAdminOnly: true }), [{ host: "ok.lan" }]);
	assert.deepEqual(clonedServers(servers, { dropAdminOnly: false }), servers);
	assert.deepEqual(clonedServers(undefined, { dropAdminOnly: true }), []);
});

it("lbResetByScheme resets only what differs", () => {
	const values = {
		...lbDefaults(),
		npmproServers: [row()],
		npmproLbMethod: "hash",
		npmproLbHashKey: "$http_host",
	};
	assert.deepEqual(lbResetByScheme(values, "path"), {
		npmproServers: [],
		npmproLbMethod: "round_robin",
		npmproLbHashKey: "",
	});
	assert.deepEqual(lbResetByScheme(values, "https"), {});
	assert.deepEqual(lbResetByScheme(lbDefaults(), "empty"), {});
	assert.deepEqual(lbResetByScheme({}, "empty"), {});
	assert.deepEqual(
		lbResetByScheme(
			{ ...lbDefaults(), npmproLbWeight: "3", npmproLbBackup: true, npmproLbFailTimeout: 20 },
			"path",
		),
		{
			npmproLbWeight: "1",
			npmproLbFailTimeout: "10",
			npmproLbBackup: false,
		},
	);
});

it("lbResetWithoutServers resets the method and the hash key", () => {
	assert.deepEqual(lbResetWithoutServers({ npmproLbMethod: "hash", npmproLbHashKey: "$http_host" }), {
		npmproLbMethod: "round_robin",
		npmproLbHashKey: "",
	});
	assert.deepEqual(lbResetWithoutServers({ npmproLbMethod: "ip_hash", npmproLbHashKey: "" }), {
		npmproLbMethod: "round_robin",
	});
	assert.deepEqual(lbResetWithoutServers(lbDefaults()), {});
	assert.deepEqual(lbResetWithoutServers({}), {});
});

it("firstServerReset sets back what differs", () => {
	assert.deepEqual(firstServerReset(lbDefaults()), {});
	assert.deepEqual(firstServerReset({}), {});
	assert.deepEqual(firstServerReset({ ...lbDefaults(), npmproLbMaxFails: "0", npmproLbDown: true }), {
		npmproLbMaxFails: "1",
		npmproLbDown: false,
	});
});

it("lbResetByPort resets for $server_port only, as a scheme change does", () => {
	const values = {
		...lbDefaults(),
		npmproServers: [row()],
		npmproLbMethod: "least_conn",
		npmproLbBackup: true,
		npmproLbWeight: "3",
	};
	assert.deepEqual(lbResetByPort(values, "$server_port"), {
		npmproServers: [],
		npmproLbMethod: "round_robin",
		npmproLbWeight: "1",
		npmproLbBackup: false,
	});
	// a pasted port with spaces resets too: the request validator trims it
	assert.deepEqual(lbResetByPort(values, "$server_port "), lbResetByPort(values, "$server_port"));
	assert.deepEqual(lbResetByPort(values, "8081"), {});
	assert.deepEqual(lbResetByPort(values, ""), {});
	assert.deepEqual(lbResetByPort(lbDefaults(), "$server_port"), {});
});
