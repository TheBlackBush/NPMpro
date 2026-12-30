// details name what comes from the old files: a hostile one has any number of names, of any length
const MAX_DETAILS = 50;
const MAX_LENGTH = 1000;

const detailsOf = (names) => {
	const shown = names.slice(0, MAX_DETAILS).map((name) => String(name).slice(0, MAX_LENGTH));
	return [...shown, ...(names.length > MAX_DETAILS ? [`+${names.length - MAX_DETAILS}`] : [])].join("\n");
};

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
		if (details?.length > 0) this.details = detailsOf(details);
	}
}

export { MigrationError };
