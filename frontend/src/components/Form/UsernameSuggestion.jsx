import { useFormContext, useWatch } from "react-hook-form";
import { Button } from "src/components/Button";
import { useIsAdmin, useUsers } from "src/hooks";
import { cn } from "src/lib/utils";
import { T } from "src/locale";
import { suggestUsername, takenUsernames } from "src/modules/UsernameSuggestion";

/**
 * "Use john" under an empty username field, from the email address of the same form. Renders nothing when there is
 * nothing to suggest.
 *
 * @param {Object}   props
 * @param {string[]} [props.taken]  usernames in use, when the user may list them
 * @param {string}   [props.className]  the space below, where the form has none between its fields
 */
function Suggestion({ taken, className }) {
	const { setValue, setFocus } = useFormContext();
	const [email, username] = useWatch({ name: ["email", "npmproUsername"] });
	const suggestion = username ? null : suggestUsername(email, taken);
	if (suggestion === null) return null;
	const use = () => {
		setValue("npmproUsername", suggestion, { shouldDirty: true, shouldValidate: true });
		// the button goes away: the focus stays in the form
		setFocus("npmproUsername");
	};
	return (
		<Button
			variant="link"
			className={cn("h-auto justify-start p-0 text-sm", className)}
			onClick={use}
			data-testid="username-suggestion"
		>
			<T id="username.use-suggestion" data={{ name: suggestion }} />
		</Button>
	);
}

// an administrator reads the list, so a name in use is not offered
function CheckedSuggestion({ userId }) {
	const { data } = useUsers();
	return data ? <Suggestion taken={takenUsernames(data, userId)} className="mb-3" /> : null;
}

/**
 * The suggestion for a signed-in user; the setup window, without users, takes Suggestion
 *
 * @param {Object} props
 * @param {number} props.userId  the user being edited, 0 for a new one
 */
function UsernameSuggestion({ userId }) {
	return useIsAdmin() ? <CheckedSuggestion userId={userId} /> : <Suggestion className="mb-3" />;
}

export { Suggestion, UsernameSuggestion };
