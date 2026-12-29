// a refused duplicate in a unique index or primary key, by driver code (the MySQL and MariaDB message holds the refused
// value): SQLite (better-sqlite3 and sqlite3) constraint codes, MySQL and MariaDB ER_DUP_ENTRY, Postgres 23505
const UNIQUE_CODES = new Set(["SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY", "ER_DUP_ENTRY", "23505"]);

/**
 * @param   {Error}  error  of a query: the driver's own from knex, or Objection's wrapper with the driver's as nativeError
 * @returns {boolean}
 */
const isUniqueViolation = (error) => UNIQUE_CODES.has((error?.nativeError ?? error)?.code);

export { isUniqueViolation };
