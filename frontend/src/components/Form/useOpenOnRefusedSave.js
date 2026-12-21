import { useState } from "react";
import { openOnRefusedSave } from "src/modules/SettingLayout";
import { useRefusal } from "./HookForm";

/**
 * The open state of a part that hides form fields (a collapsed card, a More options line). A new refused save (a
 * submit, or a click on the blocked Save: HookForm's useRefusal) with an error in one of names opens it in the same
 * render (state set while rendering, as SettingsCard does), so HookForm's first-error focus, which runs after that
 * render, finds the field mounted and shown; the user may close it again. Open or closed is view state: it
 * never touches the form's values or its dirty state.
 *
 * @param   {string[]}                names          the form paths of the fields inside
 * @param   {boolean|(() => boolean)} [initialOpen]  the state when the part mounts
 * @returns {[boolean, (open: boolean) => void]}
 */
export function useOpenOnRefusedSave(names, initialOpen = false) {
	const { count, errors } = useRefusal();
	const [state, setState] = useState(() => ({
		open: typeof initialOpen === "function" ? initialOpen() : initialOpen,
		seenSubmits: count,
	}));
	const next = openOnRefusedSave(state, { submitCount: count, errors, names });
	if (next !== state) setState(next);
	const setOpen = (open) => setState((current) => ({ ...current, open }));
	return [next.open, setOpen];
}
