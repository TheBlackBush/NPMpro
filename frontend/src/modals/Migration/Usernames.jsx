import { useId, useState } from "react";
import { ApiErrorContent, Button, ErrorAlert } from "src/components";
import { Checkbox } from "src/components/ui/checkbox";
import { useSetUser, useUsers } from "src/hooks";
import { T } from "src/locale";
import { usernameRows } from "src/modules/UsernameSuggestion";
import { showObjectSuccess } from "src/notifications";

/**
 * The usernames that the email addresses of the taken over users suggest; none is chosen before the user does it. A
 * saved one leaves the list, a refused one stays with its error.
 *
 * @param {Object}   props
 * @param {Function} props.onSaved  every chosen name was saved: the button goes away or is disabled, move the focus
 */
function Usernames({ onSaved }) {
	const { data } = useUsers();
	const { mutateAsync: setUser } = useSetUser();
	const baseId = useId();
	const [chosen, setChosen] = useState([]);
	const [saving, setSaving] = useState(false);
	const [kept, setKept] = useState(() => new Map());
	const rows = usernameRows(data ?? [], kept);
	if (rows.length === 0) return null;
	const picked = rows.filter(({ user }) => chosen.includes(user.id));
	const toggle = (id, on) => setChosen(on ? [...chosen, id] : chosen.filter((other) => other !== id));
	const save = async () => {
		setSaving(true);
		const hold = (id, row) => setKept((held) => new Map(held).set(id, row));
		// held before the first save: none of them leaves the list because another one was saved
		for (const { user, suggestion } of picked) hold(user.id, { suggestion });
		const failed = [];
		for (const { user, suggestion } of picked) {
			try {
				// biome-ignore lint/performance/noAwaitInLoops: one save after the other
				await setUser({ id: user.id, npmproUsername: suggestion });
			} catch (error) {
				failed.push(user.id);
				hold(user.id, { suggestion, error });
			}
		}
		setChosen(failed);
		setSaving(false);
		if (failed.length < picked.length) showObjectSuccess("user", "saved");
		if (failed.length === 0) onSaved();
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
				{rows.map(({ user, suggestion, error }) => (
					<li key={user.id} className="px-3 py-2">
						<div className="flex items-center gap-3">
							<Checkbox
								id={`${baseId}-${user.id}`}
								checked={chosen.includes(user.id)}
								disabled={saving}
								aria-invalid={Boolean(error)}
								aria-describedby={error ? `${baseId}-${user.id}-error` : undefined}
								onCheckedChange={(on) => toggle(user.id, on === true)}
							/>
							<label htmlFor={`${baseId}-${user.id}`} className="min-w-0 cursor-pointer wrap-anywhere">
								<span className="font-medium">{suggestion}</span>{" "}
								<span className="text-muted-foreground">{`${user.name} (${user.email})`}</span>
							</label>
						</div>
						{error ? (
							<ErrorAlert className="mt-2">
								<div id={`${baseId}-${user.id}-error`}>
									<ApiErrorContent error={error} />
								</div>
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
