// A test that drives the engine by hand (Check now, Update now) keeps a saved record pending: the first update after
// a save, which runs in the background, is switched off for that file. The app code is unchanged.

/**
 * @returns {Promise<Function>}  restores the first update
 */
const holdFirstUpdates = async () => {
	const { firstUpdates } = await import("../../internal/ddns.js");
	const { start } = firstUpdates;
	firstUpdates.start = () => Promise.resolve();
	return () => {
		firstUpdates.start = start;
	};
};

export { holdFirstUpdates };
