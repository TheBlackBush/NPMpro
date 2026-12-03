import { isIP } from "node:net";

const IP_ENTRY_CHARS = /^[0-9a-fA-F.:/]+$/u;
const DIGITS = /^\d+$/u;
const V4_BITS = 32n;
const V6_BITS = 128n;
// ::ffff:0:0/96, the IPv4-mapped addresses, as the value of their first 96 bits
const V4_MAPPED_HEAD = 0xffffn;
const V4_SIZE = 2n ** 32n;

/**
 * One IP entry: an IPv4/IPv6 address or a CIDR range (trusted proxy IPs, rate limit exclusions)
 *
 * @param   {unknown}  entry
 * @returns {boolean}
 */
const isIpOrCidr = (entry) => {
	if (typeof entry !== "string" || !IP_ENTRY_CHARS.test(entry)) return false;
	const parts = entry.split("/");
	if (parts.length > 2) return false;
	const version = isIP(parts[0]);
	if (version === 0) return false;
	if (parts.length === 1) return true;
	return DIGITS.test(parts[1]) && Number.parseInt(parts[1], 10) <= (version === 4 ? 32 : 128);
};

// numbers from and to groups of bits, with arithmetic only (an address is up to 128 bits: BigInt)
const fromGroups = (groups, size) => groups.reduce((value, group) => value * size + group, 0n);
const toGroups = (value, size, count) =>
	Array.from({ length: count }, (_v, index) => (value / size ** BigInt(count - 1 - index)) % size);

const v4Value = (address) => fromGroups(address.split(".").map(BigInt), 256n);
const v4Text = (value) => toGroups(value, 256n, 4).join(".");

// the URL parser writes an IPv6 address compressed, lower case and with an embedded IPv4 part as hex
const v6Compressed = (address) => new URL(`http://[${address}]`).hostname.slice(1, -1);
const v6Value = (address) => {
	const [head, tail] = v6Compressed(address).split("::");
	const groups = (text) => (text ? text.split(":") : []);
	const left = groups(head);
	const right = tail === undefined ? [] : groups(tail);
	const all = [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right];
	return fromGroups(
		all.map((group) => BigInt(`0x${group}`)),
		0x10000n,
	);
};
const v6Text = (value) => {
	// an IPv4-mapped address keeps its dotted form (RFC 5952)
	if (value / V4_SIZE === V4_MAPPED_HEAD) return `::ffff:${v4Text(value % V4_SIZE)}`;
	return v6Compressed(
		toGroups(value, 0x10000n, 8)
			.map((group) => group.toString(16))
			.join(":"),
	);
};

/**
 * The canonical form of one valid IP entry: the address of its network (host bits masked), IPv6 compressed and in
 * lower case, a full prefix (/32, /128) written as the bare address, so one network has one text
 *
 * @param   {string}  entry  an entry isIpOrCidr() accepts
 * @returns {string}
 */
const canonicalIpEntry = (entry) => {
	const [address, prefixText] = entry.split("/");
	const v4 = isIP(address) === 4;
	const bits = v4 ? V4_BITS : V6_BITS;
	const prefix = prefixText === undefined ? bits : BigInt(Number.parseInt(prefixText, 10));
	const value = v4 ? v4Value(address) : v6Value(address);
	const hostSize = 2n ** (bits - prefix);
	const network = (v4 ? v4Text : v6Text)(value - (value % hostSize));
	return prefix === bits ? network : `${network}/${prefix}`;
};

/**
 * A list of IP entries as it is stored: each valid entry in its canonical form, repeats of a network dropped (nested
 * networks are kept: nginx takes them); an invalid entry is only trimmed and lower-cased, so a check still names it
 *
 * @param   {unknown}  list
 * @returns {unknown}  a non-array as it is
 */
const canonicalIpList = (list) => {
	if (!Array.isArray(list)) return list;
	const seen = new Set();
	const out = [];
	for (const raw of list) {
		let entry = typeof raw === "string" ? raw.trim().toLowerCase() : raw;
		if (isIpOrCidr(entry)) entry = canonicalIpEntry(entry);
		const key = typeof entry === "string" ? entry : JSON.stringify(entry);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(entry);
	}
	return out;
};

export { canonicalIpEntry, canonicalIpList, isIpOrCidr };
