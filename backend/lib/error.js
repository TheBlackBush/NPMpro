const errs = {
	PermissionError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 403;

		constructor(message, messageI18n, options) {
			super(message || "Permission Denied", options);
			this.message_i18n = messageI18n;
		}
	},

	// a database move or its target test; details carries the driver message, shown as the error output
	DatabaseMoveError: class extends Error {
		name = this.constructor.name;
		public = true;

		constructor(code, message, { status = 400, details = null, cause } = {}) {
			super(message, cause ? { cause } : undefined);
			this.code = code;
			this.status = status;
			this.details = details;
			this.message_i18n = `database.error.${code}`;
		}
	},

	// the migrations table names migrations this version has no file for (a newer NPMpro, or another image)
	UnknownMigrationsError: class extends Error {
		name = this.constructor.name;
		public = true;

		constructor(names) {
			super(
				`The database lists migrations this NPMpro version does not have: ${names.join(", ")}. They were written by a newer NPMpro or by another image. No data was changed. To go back to the image that wrote them, first put its data folder back if NPMpro moved it (see the upgrade page of the wiki), or restore a backup of the database.`,
			);
			this.names = names;
		}
	},

	UnknownAuthRequestError: class extends Error {
		name = this.constructor.name;
		public = true;

		constructor(places) {
			super(
				`The database uses forward authentication values this NPMpro version does not know: ${places.join("; ")}. Without them these hosts would be open to everyone. No data was changed. Use a newer NPMpro, or go back to the image that wrote them (first put its data folder back if NPMpro moved it, see the upgrade page of the wiki) and choose another Auth Request there.`,
			);
			this.places = places;
		}
	},

	ItemNotFoundError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 404;

		constructor(id, options) {
			super(id ? `Not Found - ${id}` : "Not Found", options);
		}
	},

	AuthError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 401;

		constructor(message, messageI18n, options) {
			super(message, options);
			this.message_i18n = messageI18n;
		}
	},

	InternalValidationError: class extends Error {
		name = this.constructor.name;
		public = false;
		status = 400;
	},

	ConfigurationError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 400;
	},

	ValidationError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 400;

		// values: the placeholders of the translated message (message_values in the answer)
		constructor(message, messageI18n, { values, ...options } = {}) {
			super(message, options);
			this.message_i18n = messageI18n;
			if (values) this.message_values = values;
		}
	},

	// the request cannot be done now because of the state of something else (a certificate request is running)
	ConflictError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 409;

		constructor(message, messageI18n, options) {
			super(message, options);
			this.message_i18n = messageI18n;
		}
	},

	// the connection test of a CrowdSec save failed: the answer lists the checks, the UI offers "Save anyway"
	ConnectionTestError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 409;

		constructor(checks, options, forceBlocked) {
			super("The connection test failed", options);
			this.checks = checks;
			// set when forcing the save is not possible (it would lock the admin UI out too)
			this.forceBlocked = forceBlocked;
			this.message_i18n = "error.crowdsec-test-failed";
		}
	},

	AssertionFailedError: class extends Error {
		name = this.constructor.name;
		public = false;
		status = 400;
	},

	// a save (or with change, a disable, enable or delete) is stored, but nginx refused the reload (the cause may be
	// another host or a custom config). The message names nginx's first [emerg] line (else its first line) and details
	// holds all of it (shown as the output); savedId and certificateId let a window turn into the edit window of the
	// saved row
	ReloadError: class extends Error {
		name = this.constructor.name;
		public = true;
		status = 500;

		constructor(output, { savedId, certificateId, cause, change = false } = {}) {
			const text = String(output ?? "");
			const lines = text.split("\n");
			const first = lines.find((line) => line.includes("[emerg]")) ?? lines[0];
			super(
				`${change ? "Changed" : "Saved"}, but nginx could not reload: ${first}`,
				cause ? { cause } : undefined,
			);
			this.message_i18n = change ? "error.nginx-reload-after-change" : "error.nginx-reload-after-save";
			this.details = text;
			this.savedId = savedId;
			this.certificateId = certificateId;
		}
	},

	CommandError: class extends Error {
		name = this.constructor.name;
		public = false;
	},
};

export default errs;
