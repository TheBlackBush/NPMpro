// A test that drives the engine by hand (Check now, Update now) keeps a saved record pending: the first update after
// a save, which runs in the background, is switched off for that file. The app code is unchanged.

/**
 * @returns {Promise<void>}
 */
const holdFirstUpdates = async () => {
	const { firstUpdates } = await import("../../internal/ddns.js");
	firstUpdates.start = () => Promise.resolve();
};

export { holdFirstUpdates };
