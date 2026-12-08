import { Agent, setGlobalDispatcher } from "undici";

// Node 26 bundles undici 8, whose global fetch offers HTTP/2 over TLS by default (Node 24's undici 7 did not): the
// connection of an origin is shared, `connection` headers are invalid and a server shutting a worker down answers
// with a GOAWAY frame. Every global fetch of the backend stays on HTTP/1.1 as before. This works while the undici
// package and the undici inside Node share a major (8): Node's fetch reads the dispatcher from a global key that
// carries the major, so a later Node with another major ignores it (test/global-fetch.test.js pins the behaviour).
export function keepGlobalFetchOnHttp1() {
	setGlobalDispatcher(new Agent({ allowH2: false }));
}
