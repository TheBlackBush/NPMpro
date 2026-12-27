import { createColumnHelper } from "@tanstack/react-table";
import {
	Lock,
	MailPlus,
	MonitorOff,
	Power,
	ShieldCheck,
	ShieldOff,
	SquarePen,
	Trash2,
	Unlink,
	Users,
} from "lucide-react";
import { useMemo } from "react";
import {
	EmailFormatter,
	EmptyData,
	GravatarFormatter,
	RolesFormatter,
	RowActions,
	SignInFormatter,
	TrueFalseFormatter,
	ValueWithDateFormatter,
} from "src/components";
import { TableLayout } from "src/components/Table/TableLayout";
import { useAppTable } from "src/components/Table/useAppTable";
import { intl, T } from "src/locale";
import { signInActions } from "src/modules/AccountWindow";
import { resendShown, signInLabels } from "src/modules/Invitations";

const columnHelper = createColumnHelper();

const rolesSummary = (row) =>
	(row.roles.length ? row.roles : ["standard-user"])
		.map((role) => intl.formatMessage({ id: `role.${role}` }))
		.join(", ");

const signInSummary = (row) =>
	signInLabels(row)
		.map((id) => intl.formatMessage({ id }))
		.join(", ");

function UserActions({
	user,
	currentUserId,
	mfaUserIds,
	invitationsOffered,
	onEditUser,
	onEditPermissions,
	onSetPassword,
	onInviteAgain,
	onResetMfa,
	onRevokeSessions,
	onUnlinkOidc,
	onDeleteUser,
	onDisableToggle,
}) {
	// the other items act on another account: not offered on your own row
	const other = currentUserId !== user.id;
	const signIn = signInActions({
		isSelf: !other,
		hasMfa: Boolean(mfaUserIds?.has(user.id)),
		oidcLinked: Boolean(user.npmproOidcLinkedOn),
	});
	return (
		<RowActions
			// names the row, so the buttons of a list are told apart
			label={intl.formatMessage({ id: "list.row-actions" }, { name: user.name || `#${user.id}` })}
			focusKey={`user-${user.id}`}
			title={<T id="object.actions-title" tData={{ object: "user" }} data={{ id: user.id }} />}
			items={[
				{
					key: "edit",
					label: <T id="action.edit" />,
					icon: SquarePen,
					primary: true,
					ariaLabel: intl.formatMessage({ id: "list.row-edit" }, { name: user.name || `#${user.id}` }),
					onSelect: () => onEditUser?.(user.id),
				},
				{
					key: "permissions",
					label: <T id="action.permissions" />,
					icon: ShieldCheck,
					onSelect: () => onEditPermissions?.(user.id),
					hidden: !other,
				},
				{
					key: "set-password",
					label: <T id="user.set-password" />,
					icon: Lock,
					onSelect: () => onSetPassword?.(user.id),
					hidden: !signIn.includes("set-password"),
				},
				{
					key: "invite-again",
					label: <T id="user.invite-again" />,
					icon: MailPlus,
					onSelect: () => onInviteAgain?.(user.id),
					hidden: !resendShown(user, invitationsOffered),
				},
				{
					key: "reset-mfa",
					label: <T id="user.reset-mfa" />,
					icon: ShieldOff,
					onSelect: () => onResetMfa?.(user.id),
					hidden: !signIn.includes("reset-mfa"),
				},
				{
					key: "revoke-sessions",
					label: <T id="user.revoke-sessions" />,
					icon: MonitorOff,
					onSelect: () => onRevokeSessions?.(user.id),
					hidden: !signIn.includes("revoke-sessions"),
				},
				{
					key: "unlink-oidc",
					label: <T id="user.unlink-oidc" />,
					icon: Unlink,
					onSelect: () => onUnlinkOidc?.(user.id),
					hidden: !signIn.includes("unlink-oidc"),
				},
				{
					key: "toggle",
					label: <T id={user.isDisabled ? "action.enable" : "action.disable"} />,
					icon: Power,
					onSelect: () => onDisableToggle?.(user.id, user.isDisabled),
					hidden: !other,
				},
				{
					key: "delete",
					label: <T id="action.delete" />,
					icon: Trash2,
					onSelect: () => onDeleteUser?.(user.id),
					destructive: true,
					separatorBefore: true,
					hidden: !other,
				},
			]}
		/>
	);
}

// Shared with the wrapper, which hands the sortable columns to the phone "Sort by" in ListToolbar.
// The columns keep their identity between renders and the row handlers reach the cells through the table meta
// (`meta.actions`); see the top of src/components/Table/hostColumns.jsx.
export function useColumns() {
	return useMemo(
		() => [
			columnHelper.accessor((row) => row.name, {
				id: "avatar",
				enableSorting: false,
				cell: (info) => {
					const value = info.row.original;
					return <GravatarFormatter url={value.avatar} name={value.name} email={value.email} decorative />;
				},
				meta: {
					className: "w-px whitespace-nowrap pr-4 md:@max-3xl:hidden",
					mobile: "hide",
				},
			}),
			columnHelper.accessor((row) => row.name, {
				id: "name",
				meta: { mobile: "title" },
				header: intl.formatMessage({ id: "column.name" }),
				cell: (info) => {
					const value = info.row.original;
					// the name with the username and the creation date, in the formatter of the host lists' domains
					return (
						<ValueWithDateFormatter
							value={value.name}
							createdOn={value.createdOn}
							disabled={value.isDisabled}
							below={
								value.npmproUsername ? (
									<div className="text-muted-foreground" data-testid="user-username">
										{value.npmproUsername}
									</div>
								) : null
							}
						/>
					);
				},
			}),
			columnHelper.accessor((row) => row.email, {
				id: "email",
				// one line in a narrow column (the section next to the sidebar), where it would break in three
				meta: { className: "@max-3xl:whitespace-nowrap", mobile: "summary", summaryText: (row) => row.email },
				header: intl.formatMessage({ id: "column.email" }),
				cell: (info) => <EmailFormatter email={info.getValue()} />,
			}),
			columnHelper.accessor((row) => row.roles.join(", "), {
				id: "roles",
				meta: { mobile: "summary", summaryText: rolesSummary },
				header: intl.formatMessage({ id: "column.roles" }),
				cell: (info) => <RolesFormatter roles={info.row.original.roles} />,
			}),
			columnHelper.accessor((row) => signInLabels(row).join(","), {
				id: "signIn",
				meta: { mobile: "summary", summaryText: signInSummary },
				header: intl.formatMessage({ id: "column.sign-in" }),
				cell: (info) => <SignInFormatter user={info.row.original} />,
			}),
			columnHelper.accessor((row) => row.isDisabled, {
				id: "isDisabled",
				meta: { mobile: "title-below" },
				header: intl.formatMessage({ id: "column.status" }),
				cell: (info) => <TrueFalseFormatter value={!info.getValue()} />,
			}),
			columnHelper.accessor((row) => row.id, {
				id: "id",
				header: "ID",
				cell: (info) => info.getValue(),
				meta: {
					// hidden in a narrow column (the section next to the sidebar), where the e-mail needs the room
					className: "w-px whitespace-nowrap md:@max-3xl:hidden",
					mobile: "hide",
				},
			}),
			columnHelper.display({
				id: "actions",
				cell: (info) => <UserActions user={info.row.original} {...info.table.options.meta?.actions} />,
				meta: {
					className: "text-right whitespace-nowrap",
					mobile: "title-end",
				},
			}),
		],
		[],
	);
}

export default function Table({
	data,
	isFiltered,
	isFetching,
	currentUserId,
	mfaUserIds,
	invitationsOffered,
	onEditUser,
	onEditPermissions,
	onSetPassword,
	onInviteAgain,
	onResetMfa,
	onRevokeSessions,
	onUnlinkOidc,
	onDeleteUser,
	onDisableToggle,
	onNewUser,
	sorting,
	onSortingChange,
}) {
	const columns = useColumns();

	const tableInstance = useAppTable({
		columns: columnHelper.columns(columns),
		data,
		// the row handlers live here, not in the columns (see useColumns)
		meta: {
			isFetching,
			actions: {
				currentUserId,
				mfaUserIds,
				invitationsOffered,
				onEditUser,
				onEditPermissions,
				onSetPassword,
				onInviteAgain,
				onResetMfa,
				onRevokeSessions,
				onUnlinkOidc,
				onDeleteUser,
				onDisableToggle,
			},
		},
		state: { sorting },
		onSortingChange,
	});

	return (
		<TableLayout
			tableInstance={tableInstance}
			emptyState={
				<EmptyData
					icon={Users}
					object="user"
					objects="users"
					tableInstance={tableInstance}
					onNew={onNewUser}
					isFiltered={isFiltered}
				/>
			}
		/>
	);
}
