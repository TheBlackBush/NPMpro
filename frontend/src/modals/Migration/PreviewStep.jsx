import { TriangleAlert } from "lucide-react";
import { SwitchField, SwitchList } from "src/components";
import { Badge } from "src/components/ui/badge";
import { intl, T } from "src/locale";
import { keyed, PROJECTS, splitNotes, takenKinds, unlisted } from "src/modules/Migration";
import { StatusAlert } from "src/pages/Settings/StatusAlert";
import { Notes } from "./Notes";

function Users({ users }) {
	return (
		<ul
			// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs the focus for keyboard scrolling
			tabIndex={0}
			aria-label={intl.formatMessage({ id: "users" })}
			className="mt-1 max-h-48 space-y-1 overflow-auto"
		>
			{keyed(users, (user) => user.email).map(({ key, item: user }) => (
				<li key={key} className="flex flex-wrap items-center gap-2 wrap-anywhere">
					<span>{`${user.name} (${user.email})`}</span>
					{user.isAdmin ? (
						<Badge variant="secondary">
							<T id="role.admin" />
						</Badge>
					) : null}
					{user.isDisabled ? (
						<Badge variant="outline">
							<T id="disabled" />
						</Badge>
					) : null}
					{user.isYou ? (
						<Badge variant="outline">
							<T id="migration.preview.is-you" />
						</Badge>
					) : null}
					{user.isYou ? (
						<p className="w-full text-muted-foreground">
							<T id="migration.preview.is-you.hint" />
						</p>
					) : null}
				</li>
			))}
		</ul>
	);
}

// one kind of what comes over: its count, and the list behind it where there is one
function Kind({ labelId, count, names, users }) {
	const list = users ?? names;
	const title = (
		<>
			<T id={labelId} /> <span className="text-muted-foreground">{count}</span>
		</>
	);
	// the default site is a value, not a name: nothing to open
	if (list.length === 0) return <div className="px-3 py-2">{title}</div>;
	const more = unlisted(list, count);
	return (
		<details className="px-3 py-2">
			<summary className="cursor-pointer">{title}</summary>
			{users ? (
				<Users users={users} />
			) : (
				<ul
					// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs the focus for keyboard scrolling
					tabIndex={0}
					aria-label={intl.formatMessage({ id: labelId })}
					className="mt-1 max-h-48 list-disc overflow-auto pl-5 wrap-anywhere"
				>
					{keyed(names).map(({ key, item }) => (
						<li key={key}>{item}</li>
					))}
				</ul>
			)}
			{more > 0 ? (
				<p className="mt-1 text-muted-foreground">
					<T id="migration.preview.more" data={{ count: more }} />
				</p>
			) : null}
		</details>
	);
}

/**
 * What a takeover brings, changes and leaves to the user, with the two switches
 *
 * @param {Object}   props
 * @param {Object}   props.preview
 * @param {{ users: boolean, customNginx: boolean }} props.choices
 * @param {Function} props.onChange  (choices) => void
 */
function PreviewStep({ preview, choices, onChange }) {
	const { changed, attention } = splitNotes(preview.notes);
	return (
		<>
			<p className="mb-3">
				<T id="migration.preview.found" data={{ project: PROJECTS[preview.project].name }} />
			</p>
			<h3 className="mb-1 text-sm font-bold">
				<T id="migration.preview.taken" />
			</h3>
			<div className="mb-3 divide-y rounded-lg border text-sm">
				{takenKinds(preview, choices).map(({ key, labelId, count, names }) => (
					<Kind
						key={key}
						labelId={labelId}
						count={count}
						names={names}
						users={key === "users" ? preview.users : undefined}
					/>
				))}
			</div>
			<Notes titleId="migration.preview.changed" notes={changed} />
			<Notes titleId="migration.preview.attention" notes={attention} />
			{preview.skippedLinks > 0 ? (
				<p className="mb-3 text-sm text-muted-foreground">
					<T id="migration.preview.skipped-links" data={{ count: preview.skippedLinks }} />
				</p>
			) : null}
			<SwitchList>
				<SwitchField
					id="migration-users"
					label={<T id="users" />}
					hint={<T id="migration.preview.users.hint" />}
					checked={choices.users}
					onChange={(event) => onChange({ ...choices, users: event.target.checked })}
				/>
				{preview.counts.customNginx > 0 ? (
					<SwitchField
						id="migration-custom-nginx"
						label={<T id="migration.custom-nginx" />}
						hint={<T id="migration.preview.custom-nginx.hint" />}
						checked={choices.customNginx}
						onChange={(event) => onChange({ ...choices, customNginx: event.target.checked })}
					/>
				) : null}
			</SwitchList>
			<StatusAlert
				variant="warning"
				icon={TriangleAlert}
				className="mt-3"
				id="migration.preview.old-off"
				live={false}
			/>
		</>
	);
}

export { PreviewStep };
