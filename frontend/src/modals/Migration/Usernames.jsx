import { useId, useState } from "react";
import { ApiErrorContent, Button, ErrorAlert } from "src/components";
import { Checkbox } from "src/components/ui/checkbox";
import { useSetUser, useUsers } from "src/hooks";
import { T } from "src/locale";
import { suggestUsernames } from "src/modules/UsernameSuggestion";

/**
 * The usernames that the email addresses of the taken over users suggest; none is chosen before the user does it. A
 * saved one leaves the list, a refused one stays with its error.
 */
function Usernames() {
	const { data, isError } = useUsers();
	const { mutateAsync: setUser } = useSetUser();
	const baseId = useId();
	const [chosen, setChosen] = useState([]);
	const [saving, setSaving] = useState(false);
	const [errors, setErrors] = useState({});
	const rows = suggestUsernames(data ?? []);
	// without a list (the session ended with the takeover or the move) there is nothing to offer and nothing to report
	if (isError || rows.length === 0) return null;
	const picked = rows.filter(({ user }) => chosen.includes(user.id));
	const toggle = (id, on) => setChosen(on ? [...chosen, id] : chosen.filter((other) => other !== id));
	const save = async () => {
		setSaving(true);
		const failed = {};
		for (const { user, suggestion } of picked) {
			try {
				// biome-ignore lint/performance/noAwaitInLoops: one save after the other, the users API is rate limited
				await setUser({ id: user.id, npmproUsername: suggestion });
			} catch (error) {
				failed[user.id] = error;
			}
		}
		setErrors(failed);
		setChosen(Object.keys(failed).map(Number));
		setSaving(false);
	};
	return (
		<div className="mb-3">
			<h3 className="mb-1 text-sm font-bold">
				<T id="migration.usernames" />
			</h3>
			<p className="mb-2 text-sm text-muted-foreground">
				<T id="migration.usernames.hint" />
			</p>
			<ul className="max-h-64 divide-y overflow-auto rounded-lg border text-sm">
				{rows.map(({ user, suggestion }) => (
					<li key={user.id} className="px-3 py-2">
						<div className="flex items-center gap-3">
							<Checkbox
								id={`${baseId}-${user.id}`}
								checked={chosen.includes(user.id)}
								disabled={saving}
								onCheckedChange={(on) => toggle(user.id, on === true)}
							/>
							<label htmlFor={`${baseId}-${user.id}`} className="min-w-0 cursor-pointer wrap-anywhere">
								<span className="font-medium">{suggestion}</span>{" "}
								<span className="text-muted-foreground">{`${user.name} (${user.email})`}</span>
							</label>
						</div>
						{errors[user.id] ? (
							<ErrorAlert className="mt-2">
								<ApiErrorContent error={errors[user.id]} />
							</ErrorAlert>
						) : null}
					</li>
				))}
			</ul>
			<Button className="mt-2" isLoading={saving} disabled={picked.length === 0} onClick={save}>
				<T id="migration.usernames.save" />
			</Button>
		</div>
	);
}

export { Usernames };
