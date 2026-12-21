import { Model } from "objection";
import Certificate from "./certificate.js";
import HostModel from "./host-model.js";
import { StreamServer } from "./upstream_server.js";
import User from "./user.js";

class Stream extends HostModel {
	static boolFields = [
		"enabled",
		"tcp_forwarding",
		"udp_forwarding",
		"npmpro_proxy_tls",
		"npmpro_nginx_online",
		"npmpro_mtls_verify_client_optional",
		"npmpro_lb_backup",
		"npmpro_lb_down",
		"npmpro_rate_limit_enabled",
		"npmpro_rate_limit_dry_run",
	];

	static droppedColumns = ["is_deleted", "meta"];

	static writeOnlyFields = ["domain_names"];

	static insertDefaults() {
		return { meta: {}, npmpro_tags: [], npmpro_advanced_config: "", npmpro_nginx_err: "" };
	}

	static tableName = "stream";

	static jsonAttributes = ["meta", "npmpro_tags"];

	static get relationMappings() {
		return {
			owner: {
				relation: Model.HasOneRelation,
				modelClass: User,
				join: {
					from: "stream.owner_user_id",
					to: "user.id",
				},
			},
			certificate: {
				relation: Model.HasOneRelation,
				modelClass: Certificate,
				join: {
					from: "stream.certificate_id",
					to: "certificate.id",
				},
			},
			npmpro_servers: {
				relation: Model.HasManyRelation,
				modelClass: StreamServer,
				join: {
					from: "stream.id",
					to: "npmpro_stream_server.stream_id",
				},
				modify: (qb) => {
					qb.orderBy("npmpro_stream_server.position");
				},
			},
		};
	}
}

export default Stream;
