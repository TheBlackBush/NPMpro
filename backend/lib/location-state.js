/**
 * Whether a custom location is switched off. A missing flag means enabled; a stored flag is on only as true or 1, so
 * a raw 0, "0" or "false" is off. The one test for the rendered locations, their upstreams and their rate limit, so a
 * location is never rendered without the limit it should have.
 *
 * @param   {Object}  location  a custom location row
 * @returns {boolean}
 */
const isLocationOff = (location) => {
	const flag = location.npmpro_enabled;
	return flag !== undefined && flag !== null && flag !== true && flag !== 1;
};

export { isLocationOff };
