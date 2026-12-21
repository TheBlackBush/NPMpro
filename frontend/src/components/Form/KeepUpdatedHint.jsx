import { useCanManage, useDdnsSuggestions } from "src/hooks";
import { suggestionsFor } from "src/modules/DdnsSuggestions";
import { CERTIFICATES } from "src/modules/Permissions";

/**
 * The names of a host that the server suggests keeping updated, by lower case name. The server suggests names of saved
 * hosts that no Dynamic DNS record has yet and that a credential of the user could update, so a name only typed in the
 * window has an entry only when another saved host has it too. The server suggests at most 100 names, so a name past
 * that cap has none (accepted). Empty without Certificates manage.
 *
 * @param   {string[]} names  the names of the host window
 * @param   {boolean} [enabled]  false: no request (a window that offers no Keep updated)
 * @returns {Map<string, Object>}
 */
export function useKeepUpdated(names, enabled = true) {
	const canManage = useCanManage(CERTIFICATES);
	const { data: suggestions } = useDdnsSuggestions({ enabled: enabled && canManage });
	const found = enabled && canManage ? suggestionsFor(names, suggestions) : [];
	return new Map(found.map((entry) => [entry.name.toLowerCase(), entry]));
}
