import errs from "../lib/error.js";
import { castJsonIfNeed } from "../lib/helpers.js";
import { STREAM_GRAPH } from "../lib/host-expand.js";
import { effectiveEnv } from "../lib/runtime-config.js";
import { cleanStreamData, reservedPortClash, streamsConflict } from "../lib/stream-rules.js";
import { assertServerRules, cleanLbFields } from "../lib/upstream-servers.js";
import streamModel from "../models/stream.js";
import createHostService from "./host-service.js";
import { deleteServers, replaceServers } from "./upstream-server-rows.js";

/**
 * An incoming port is unique per protocol (nginx refuses a second listen). Only enabled streams count, and every
 * owner's streams are checked, not only the caller's. `ownId` is the stream being updated. An enabled stream may not
 * cover a port NPMpro itself listens on, for the protocols the stream uses.
 */
const assertPortFree = async (stream, ownId) => {
	if (!stream.enabled) return;
	const reserved = reservedPortClash(stream, effectiveEnv());
	if (reserved) {
		const protocol = reserved.protocol.toUpperCase();
		throw new errs.ValidationError(
			`The incoming port ${stream.incoming_port} covers port ${reserved.port} (${protocol}), which NPMpro itself listens on (${reserved.setting}). Choose another port.`,
			"error.stream-port-reserved",
			{ values: { port: reserved.port, protocol, setting: reserved.setting } },
		);
	}
	const query = streamModel.query().where("enabled", 1);
	if (ownId) query.whereNot("id", ownId);
	const clash = (await query).find((other) => streamsConflict(stream, other));
	if (clash) {
		throw new errs.ValidationError(
			`Another stream already uses the incoming port ${clash.incoming_port} for the same protocol. A port can be used once for TCP and once for UDP.`,
		);
	}
};

const LISTEN_FIELDS = ["tcp_forwarding", "udp_forwarding", "enabled"];

const internalStream = createHostService({
	type: { hostType: "stream", auditType: "stream", permission: "streams", takenType: null, label: "Stream" },
	model: streamModel,
	expand: ["certificate"],
	hooks: {
		// the stored row is merged into the payload before anything else, so it is loaded first
		loadExistingFirst: true,
		prepareCreate: (data) => cleanStreamData(data),
		prepareUpdate: (data, existingRow) => cleanStreamData(data, existingRow),
		assertFreeOnCreate: (data) => assertPortFree({ ...data, enabled: data.enabled ?? true }),
		// a save that keeps the listener passes on a row that already duplicates another
		assertFreeOnUpdate: async (data, existingRow) => {
			const changesListen =
				data.incoming_port !== existingRow.incoming_port ||
				LISTEN_FIELDS.some((field) => Boolean(data[field]) !== Boolean(existingRow[field]));
			if (changesListen) await assertPortFree(data, data.id);
		},
		assertFreeOnEnable: (row) => assertPortFree({ ...row, enabled: true }, row.id),
		cleanData: (_access, _createCertificate, data) => {
			cleanLbFields(data, "stream");
			assertServerRules(data, "stream");
			return data;
		},
		insertRow: (data) =>
			streamModel.transaction(async (trx) => {
				const insertedRow = await streamModel.query(trx).insertAndFetch(data);
				await replaceServers(trx, "stream", insertedRow.id, data.npmpro_servers);
				return insertedRow;
			}),
		patchRow: (data) =>
			streamModel.transaction(async (trx) => {
				await streamModel.query(trx).where({ id: data.id }).patch(data);
				await replaceServers(trx, "stream", data.id, data.npmpro_servers);
			}),
		deleteRow: (row) =>
			streamModel.transaction(async (trx) => {
				await deleteServers(trx, "stream", row.id);
				await streamModel.query(trx).deleteById(row.id);
			}),
		allowGraph: STREAM_GRAPH,
		baseGraph: "[npmpro_servers]",
		listGraph: "[owner,certificate,npmpro_servers]",
		applyListOrder: (query) => query.orderBy("incoming_port", "ASC"),
		applySearch: (query, searchQuery) =>
			query.where(function () {
				this.where(castJsonIfNeed("incoming_port"), "like", `%${searchQuery}%`)
					.orWhere(castJsonIfNeed("forwarding_port"), "like", `%${searchQuery}%`)
					.orWhere("forwarding_host", "like", `%${searchQuery}%`)
					.orWhere("npmpro_description", "like", `%${searchQuery}%`)
					.orWhere(castJsonIfNeed("npmpro_tags"), "like", `%${searchQuery}%`)
					.orWhereExists(function () {
						this.select(1)
							.from("npmpro_stream_server")
							.whereRaw("npmpro_stream_server.stream_id = stream.id")
							.andWhere("npmpro_stream_server.host", "like", `%${searchQuery}%`);
					});
			}),
	},
});

export default internalStream;
