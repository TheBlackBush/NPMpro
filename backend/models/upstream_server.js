import { Model } from "objection";
import db from "../db.js";
import { convertBoolFieldsToInt, convertIntFieldsToBool } from "../lib/helpers.js";

Model.knex(db());

const boolFields = ["backup", "down"];
// a server is returned as the seven fields the API takes, so a GET answer can be sent back as it is
const HIDDEN = ["id", "position", "proxy_host_id", "location_id", "stream_id"];

class UpstreamServer extends Model {
	$parseDatabaseJson(json) {
		return convertIntFieldsToBool(super.$parseDatabaseJson(json), boolFields);
	}

	$formatDatabaseJson(json) {
		return super.$formatDatabaseJson(convertBoolFieldsToInt(json, boolFields));
	}

	$formatJson(json) {
		const out = super.$formatJson(json);
		for (const key of HIDDEN) delete out[key];
		return out;
	}
}

class ProxyHostServer extends UpstreamServer {
	static tableName = "npmpro_proxy_host_server";
}

class LocationServer extends UpstreamServer {
	static tableName = "npmpro_location_server";
}

class StreamServer extends UpstreamServer {
	static tableName = "npmpro_stream_server";
}

export { LocationServer, ProxyHostServer, StreamServer, UpstreamServer };
