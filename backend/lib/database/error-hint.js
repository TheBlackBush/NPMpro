// A database error whose cause the operator can fix: it gets a message that names the fix instead of "Internal Error".

const SSL = "DB_MYSQL_SSL=true";
const SSL_SELF_SIGNED = `${["DB_MYSQL_SSL", "REJECT", "UNAUTHORIZED"].join("_")}=false`;
const SHA2_PASSWORD = /caching_sha2_password/u;
const RSA_KEY = /RSA public key/u;

const MYSQL_TLS = {
	status: 503,
	message: `MySQL refused the sign-in over an unencrypted connection: set ${SSL} (and ${SSL_SELF_SIGNED} for its own certificate)`,
	i18n: "error.database-mysql-tls",
};
const DATA_FULL = {
	status: 507,
	message: "The data folder is full: free space and try again",
	i18n: "error.data-full",
};
const DATABASE_BUSY = { status: 503, message: "The database is busy, try again", i18n: "error.database-busy" };

/**
 * @param   {*}  err  an error thrown by a database call
 * @returns {{ status: number, message: string, i18n: string }|null}
 */
const databaseErrorHint = (error) => {
	// Objection wraps the driver error (nativeError); the driver's code and message are what name the cause
	const err = error?.nativeError ?? error;
	const code = err?.code;
	const text = String(err?.message ?? "");
	if (code === "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED" || (SHA2_PASSWORD.test(text) && RSA_KEY.test(text))) {
		return MYSQL_TLS;
	}
	if (code === "SQLITE_FULL" || code === "ENOSPC") return DATA_FULL;
	if (code === "SQLITE_BUSY") return DATABASE_BUSY;
	return null;
};

/** The message with the fix appended when it names a known cause, for the startup log */
const withErrorHint = (message) => {
	const hint = databaseErrorHint({ message });
	return hint ? `${message} (${hint.message})` : message;
};

export { databaseErrorHint, withErrorHint };
