import { Agent, setGlobalDispatcher } from "undici";

// Node 26's undici 8 offers HTTP/2 over TLS by default: connections of an origin are shared, `connection` headers are
// invalid and a server shutting a worker down answers with a GOAWAY frame. Keeps every global fetch on HTTP/1.1. Works
// while the undici package and the undici inside Node share a major (8): Node's fetch reads the dispatcher from a
// global key that carries the major, so a later Node with another major ignores it (test/global-fetch.test.js pins it).
export function keepGlobalFetchOnHttp1() {
	setGlobalDispatcher(new Agent({ allowH2: false }));
}
