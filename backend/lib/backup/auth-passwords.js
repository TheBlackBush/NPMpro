import bcrypt from "bcryptjs";
import { isPasswordHash } from "../htpasswd.js";

// a backup of an nginx-proxy-manager database holds the password itself: it is stored as a bcrypt hash
const hashedAuthRow = async (row) =>
	row.password && !isPasswordHash(row.password) ? { ...row, password: await bcrypt.hash(row.password, 5) } : row;

const hashedAuthRows = async (rows) => await Promise.all(rows.map(hashedAuthRow));

export { hashedAuthRow, hashedAuthRows };
