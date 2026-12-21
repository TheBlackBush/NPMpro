import { Model } from "objection";
import Certificate from "./certificate.js";
import HostModel from "./host-model.js";
import User from "./user.js";

class DeadHost extends HostModel {
	static boolFields = [
		"ssl_forced",
		"npmpro_http3_support",
		"enabled",
		"hsts_enabled",
		"hsts_subdomains",
		"npmpro_nginx_online",
		"npmpro_mtls_verify_client_optional",
		"npmpro_rate_limit_enabled",
		"npmpro_rate_limit_dry_run",
		"npmpro_rate_limit_private",
	];

	static droppedColumns = ["is_deleted", "meta", "http2_support"];

	static emptyWhenNull = ["npmpro_page_html"];

	static insertDefaults() {
		return {
			domain_names: [],
			meta: {},
			npmpro_tags: [],
			advanced_config: "",
			npmpro_nginx_err: "",
			npmpro_page: "global",
			npmpro_rate_limit_exclude: [],
		};
	}

	static tableName = "dead_host";

	static jsonAttributes = ["domain_names", "meta", "npmpro_tags", "npmpro_rate_limit_exclude"];

	static get relationMappings() {
		return {
			owner: {
				relation: Model.HasOneRelation,
				modelClass: User,
				join: {
					from: "dead_host.owner_user_id",
					to: "user.id",
				},
			},
			certificate: {
				relation: Model.HasOneRelation,
				modelClass: Certificate,
				join: {
					from: "dead_host.certificate_id",
					to: "certificate.id",
				},
			},
		};
	}
}

export default DeadHost;
