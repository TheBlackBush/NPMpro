import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(argon2);

const STRONG = Object.freeze({ memory: 65536, passes: 3, parallelism: 4 });
const MINIMAL = Object.freeze({ memory: 19456, passes: 2, parallelism: 1 });
// the highest cost a stored hash may ask for: it can come from the database of another installation
const MOST = Object.freeze({ memory: 262144, passes: 10, parallelism: 16 });
const TEST = Object.freeze({ memory: 64, passes: 1, parallelism: 1 });

/**
 * The cost of a new hash: the second recommended option of RFC 9106, or with minimal the OWASP minimum (for randomly
 * generated secrets). NPMPRO_TEST_ARGON2=fast (tests) gives a cheap cost only together with NPMPRO_TEST_ROOT, which
 * the image never sets.
 *
 * @param   {Boolean} minimal
 * @param   {Object}  [env]
 * @returns {{ memory: number, passes: number, parallelism: number }}
 */
const hashParams = (minimal, env = process.env) => {
	if (env.NPMPRO_TEST_ROOT && env.NPMPRO_TEST_ARGON2 === "fast") return TEST;
	return minimal ? MINIMAL : STRONG;
};

/**
 * Hashes a secret with argon2id, encoded as JSON, with the cost of hashParams()
 *
 * @param   {String}  plain
 * @param   {Boolean} minimal
 * @returns {Promise<String>}
 */
const hash = async (plain, minimal = false) => {
	const params = hashParams(minimal);
	const nonce = randomBytes(16);
	const tag = await derive("argon2id", { message: plain, nonce, tagLength: 32, ...params });

	return JSON.stringify({ ...params, nonce: nonce.toString("base64"), tag: tag.toString("base64") });
};

/**
 * Verifies a secret against a stored hash, using the cost it carries (up to MOST) and nothing else of it
 *
 * @param   {String} plain
 * @param   {String} stored
 * @returns {Promise<Boolean>}
 */
const verify = async (plain, stored) => {
	try {
		const { nonce, tag, memory, passes, parallelism } = JSON.parse(stored);
		const params = { memory, passes, parallelism };
		if (Object.entries(params).some(([name, value]) => !Number.isInteger(value) || value > MOST[name]))
			return false;
		const expected = Buffer.from(tag, "base64");
		const actual = await derive("argon2id", {
			message: plain,
			nonce: Buffer.from(nonce, "base64"),
			tagLength: expected.length,
			...params,
		});

		return timingSafeEqual(actual, expected);
	} catch {
		return false;
	}
};

let dummyHash;

/**
 * Runs a full verify against a fixed hash and answers false: a sign-in for an unknown, disabled or passwordless account
 * then costs the same time as a wrong password, so the answer time does not tell which emails exist.
 *
 * @param   {String} plain
 * @returns {Promise<false>}
 */
const verifyDummy = async (plain) => {
	dummyHash ??= hash(randomBytes(32).toString("base64"));
	await verify(String(plain ?? ""), await dummyHash);
	return false;
};

// an object, so the sign-in calls it through a property a test can watch
const loginTiming = { verifyDummy };

export { hash, hashParams, loginTiming, verify };
