/**
 * An error of the takeover of an older installation; the client shows it as migration.error.<code>, with details (file
 * or migration names, never a value from the old data) as the technical output
 */
class MigrationError extends Error {
	name = this.constructor.name;
	public = true;

	constructor(code, message, { status = 400, details, ...options } = {}) {
		super(message, options);
		this.code = code;
		this.status = status;
		this.message_i18n = `migration.error.${code}`;
		if (details?.length > 0) this.details = details.join("\n");
	}
}

export { MigrationError };
