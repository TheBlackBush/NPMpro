import { cleanRateLimit } from "../lib/rate-limit.js";
import redirectionHostModel from "../models/redirection_host.js";
import internalHost from "./host.js";
import createHostService from "./host-service.js";

const internalRedirectionHost = createHostService({
	type: {
		hostType: "redirection_host",
		auditType: "redirection-host",
		permission: "redirection_hosts",
		takenType: "redirection",
		label: "Host",
	},
	model: redirectionHostModel,
	expand: ["certificate"],
	hooks: {
		cleanData: (_access, createCertificate, data, existingRow) =>
			cleanRateLimit(internalHost.cleanSslHstsData(createCertificate, data, existingRow)),
	},
});

export default internalRedirectionHost;
