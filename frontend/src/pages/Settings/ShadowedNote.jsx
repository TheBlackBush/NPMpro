import { Lock } from "lucide-react";
import { SettingLineNote } from "src/components";
import { intl, T } from "src/locale";
import { shadowedNames } from "src/modules/ShadowedNote";

/**
 * The note of a Settings card (lines body) whose environment variables hide saved values: the names of the variables
 * for the keys of this card only; nothing when none hides a value
 *
 * @param {Object}   props
 * @param {Object}   [props.settings]  the loaded settings answer (shadowed, lockedBy)
 * @param {string[]} [props.keys]      the card's keys (camelCase)
 * @param {Object}   [props.fixed]     variable names that locked_by does not carry (key to name)
 * @param {string[]} [props.names]     the names already worked out (instead of settings and keys)
 */
function ShadowedNote({ settings, keys, fixed, names: given }) {
	const names = given ?? shadowedNames(settings?.shadowed, { ...settings?.lockedBy, ...fixed }, keys);
	if (names.length === 0) return null;
	return (
		<SettingLineNote icon={Lock} data-shadowed-note="">
			<T id="settings.shadowed.note" data={{ names: intl.formatList(names, { type: "conjunction" }) }} />
		</SettingLineNote>
	);
}

export { ShadowedNote };
