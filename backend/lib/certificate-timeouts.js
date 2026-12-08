// The longest DNS propagation wait a certificate request may ask for: the maximum of npmpro_propagation_seconds in
// schema/components/certificate-object.json (a test keeps the two equal)
const MAX_PROPAGATION_SECONDS = 3600;
// How long a certificate route keeps its connection while certbot runs: the longest propagation wait plus time for the
// ACME order. Node's socket timeout cuts the answer off, not certbot, so it must stay above the wait.
const CERTIFICATE_REQUEST_TIMEOUT_MS = 2 * 60 * 60 * 1000;

export { CERTIFICATE_REQUEST_TIMEOUT_MS, MAX_PROPAGATION_SECONDS };
