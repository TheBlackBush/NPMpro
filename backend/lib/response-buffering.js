// The response buffering modes of proxy hosts and custom locations (schema/common.json lists the same, in this
// order; test/response-buffering.test.js keeps them equal). The first is nginx's default and writes no line.
const RESPONSE_BUFFERING_MODES = Object.freeze([
	"on_auto",
	"on_forced",
	"ram_only_auto",
	"ram_only_forced",
	"off_auto",
	"off_forced",
]);
const RESPONSE_BUFFERING_DEFAULT = RESPONSE_BUFFERING_MODES[0];

export { RESPONSE_BUFFERING_DEFAULT, RESPONSE_BUFFERING_MODES };
