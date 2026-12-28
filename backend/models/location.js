import { Model } from "objection";
import db from "../db.js";
import { convertBoolFieldsToInt, convertIntFieldsToBool } from "../lib/helpers.js";
import AccessList from "./access_list.js";
import { LocationServer } from "./upstream_server.js";

Model.knex(db());

const boolFields = [
	"npmpro_enabled",
	"npmpro_noindex",
	"npmpro_crowdsec_appsec",
	"npmpro_crowdsec_bot_detection_off",
	"npmpro_proxy_request_buffering",
	"npmpro_upstream_compression",
	"npmpro_fancyindex",
	"npmpro_lb_backup",
	"npmpro_lb_down",
];

class Location extends Model {
	$beforeInsert() {
		this.advanced_config ??= "";
	}

	$parseDatabaseJson(json) {
		return convertIntFieldsToBool(super.$parseDatabaseJson(json), boolFields);
	}

	$formatDatabaseJson(json) {
		return super.$formatDatabaseJson(convertBoolFieldsToInt(json, boolFields));
	}

	static tableName = "npmpro_location";

	static get relationMappings() {
		return {
			npmpro_servers: {
				relation: Model.HasManyRelation,
				modelClass: LocationServer,
				join: {
					from: "npmpro_location.id",
					to: "npmpro_location_server.location_id",
				},
				modify: (qb) => {
					qb.orderBy("npmpro_location_server.position");
				},
			},
			access_lists: {
				relation: Model.ManyToManyRelation,
				modelClass: AccessList,
				join: {
					from: "npmpro_location.id",
					through: {
						from: "npmpro_proxy_host_access_list.location_id",
						to: "npmpro_proxy_host_access_list.access_list_id",
					},
					to: "access_list.id",
				},
				modify: (qb) => {
					qb.orderBy("npmpro_proxy_host_access_list.position");
				},
			},
		};
	}
}

export default Location;
