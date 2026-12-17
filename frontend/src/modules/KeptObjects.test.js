import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isOthersObject, keptObjects, listsOfIds, withKeptCertificates, withoutKeptObjects } from "./KeptObjects.js";
import { acmeRenewalNotice, newLocation, proxyHostDefaults, proxyHostPayload } from "./ProxyHostForms.js";

const FOREIGN = { id: 7, name: "theirs" };
const OWN = { id: 8, name: "mine", ownerUserId: 2 };
const HOST = {
	certificateId: 5,
	npmproMtlsCertificateId: 6,
	npmproMtlsVerifyClientOptional: true,
	npmproMtlsBypassAuthRequest: true,
	sslForced: true,
	npmproHttp3Support: true,
	hstsEnabled: true,
	hstsSubdomains: true,
	accessLists: [FOREIGN, OWN],
	locations: [{ path: "/a", accessLists: [FOREIGN] }],
	npmproKeptCertificates: [{ id: 5 }, { id: 6 }],
};

describe("kept objects", () => {
	it("tells another owner's object from an own one", () => {
		assert.equal(isOthersObject(FOREIGN), true);
		assert.equal(isOthersObject(OWN), false);
		assert.equal(isOthersObject(undefined), false);
	});

	it("collects them once, from the host and its locations", () => {
		assert.deepEqual(keptObjects(HOST), { certificates: [{ id: 5 }, { id: 6 }], accessLists: [FOREIGN] });
		assert.deepEqual(keptObjects(undefined), { certificates: [], accessLists: [] });
		assert.deepEqual(keptObjects({ accessLists: [OWN] }), { certificates: [], accessLists: [] });
	});

	it("a clone leaves them out with the options that need them", () => {
		const clone = withoutKeptObjects(HOST);
		assert.equal(clone.certificateId, 0);
		assert.equal(clone.npmproMtlsCertificateId, 0);
		for (const key of [
			"sslForced",
			"npmproHttp3Support",
			"hstsEnabled",
			"hstsSubdomains",
			"npmproMtlsVerifyClientOptional",
			"npmproMtlsBypassAuthRequest",
		]) {
			assert.equal(clone[key], false, key);
		}
		assert.deepEqual(clone.accessLists, [OWN]);
		assert.deepEqual(clone.locations[0].accessLists, []);
		// the saved row is not changed
		assert.equal(HOST.certificateId, 5);
	});

	it("a clone keeps an own certificate, and only the CA goes when only it is another owner's", () => {
		const clone = withoutKeptObjects({ ...HOST, npmproKeptCertificates: [{ id: 6 }] });
		assert.equal(clone.certificateId, 5);
		assert.equal(clone.sslForced, true);
		assert.equal(clone.npmproMtlsCertificateId, 0);
		const own = withoutKeptObjects({ ...HOST, npmproKeptCertificates: undefined, locations: undefined });
		assert.equal(own.npmproMtlsCertificateId, 6);
		assert.equal(own.npmproMtlsVerifyClientOptional, true);
		assert.deepEqual(own.locations, []);
	});
});

// the host of the window can be one of the user's own that another user put a certificate or access list on
describe("kept objects on a host of the user", () => {
	const OWN_HOST = { ...HOST, id: 5, ownerUserId: 2, npmproAccessListType: "custom", forwardScheme: "http" };

	it("depends on the objects, not on who owns the host", () => {
		assert.deepEqual(keptObjects(OWN_HOST), keptObjects({ ...OWN_HOST, ownerUserId: 3 }));
		assert.deepEqual(keptObjects(OWN_HOST).accessLists, [FOREIGN]);
		const clone = withoutKeptObjects(OWN_HOST);
		assert.equal(clone.certificateId, 0);
		assert.deepEqual(clone.accessLists, [OWN]);
		assert.equal(clone.npmproAccessListType, "custom");
	});

	it("a clone whose lists were all another user's has none left and stays custom", () => {
		const clone = withoutKeptObjects({ ...OWN_HOST, accessLists: [FOREIGN] });
		assert.deepEqual(clone.accessLists, []);
		assert.equal(clone.npmproAccessListType, "custom");
		assert.deepEqual(proxyHostDefaults(clone, { isClone: true }).npmproAccessListIds, []);
	});

	it("an answer without a mark shows nothing (administrator, All Items, own objects only)", () => {
		const whole = {
			...OWN_HOST,
			npmproKeptCertificates: undefined,
			accessLists: [OWN, { id: 9, name: "x", ownerUserId: 1 }],
			locations: [{ path: "/a", accessLists: [{ id: 9, name: "x", ownerUserId: 1 }] }],
		};
		assert.deepEqual(keptObjects(whole), { certificates: [], accessLists: [] });
		assert.deepEqual(withoutKeptObjects(whole), whole);
		assert.equal(isOthersObject({ id: 9, ownerUserId: 0 }), false);
	});

	it("the answer's list of kept certificates is never sent back in a save or a clone", () => {
		const request = proxyHostPayload(proxyHostDefaults(OWN_HOST));
		assert.equal("npmproKeptCertificates" in proxyHostDefaults(OWN_HOST), false);
		assert.equal("npmproKeptCertificates" in request, false);
		const cloned = proxyHostPayload(proxyHostDefaults(withoutKeptObjects(OWN_HOST), { isClone: true }));
		assert.equal("npmproKeptCertificates" in cloned, false);
		assert.equal(JSON.stringify(cloned).includes("Kept"), false);
	});
});

describe("kept objects in the notes of the window", () => {
	it("the chosen lists in their order, a kept one in its place with only what the server shows of it", () => {
		const own = [
			{ id: 8, name: "mine", satisfyAny: true },
			{ id: 9, name: "other", satisfyAny: false },
		];
		const kept = [{ id: 7, name: "theirs" }];
		assert.deepEqual(listsOfIds([7, 8, 3], own, kept), [kept[0], own[0]]);
		assert.deepEqual(listsOfIds([8, 9], own, kept), own);
		assert.deepEqual(listsOfIds([7], undefined, kept), kept);
		assert.equal(listsOfIds([7, 8], own, kept)[0].satisfyAny, undefined);
	});

	it("the certificates of the user and the kept ones of the host, each once", () => {
		const own = [{ id: 1, provider: "letsencrypt" }];
		const kept = [
			{ id: 1, provider: "other" },
			{ id: 5, provider: "letsencrypt" },
		];
		assert.deepEqual(withKeptCertificates(own, kept), [own[0], kept[1]]);
		assert.deepEqual(withKeptCertificates(undefined, kept), kept);
		const row = newLocation({ path: "/.well-known/acme-challenge/" });
		assert.equal(acmeRenewalNotice(row, { certificateId: 5, npmproDnsChallenge: false }, own), false);
		assert.equal(
			acmeRenewalNotice(row, { certificateId: 5, npmproDnsChallenge: false }, withKeptCertificates(own, kept)),
			true,
		);
	});
});
