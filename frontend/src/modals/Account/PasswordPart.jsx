import { Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useWatch } from "react-hook-form";
import { updateAuth } from "src/api/backend";
import { ApiErrorContent, ErrorAlert, FormSubmit, NoticeAlert } from "src/components";
import { HookForm, PasswordField, PasswordStrength, useAppForm, useRecheckDependent } from "src/components/Form";
import { useHealth, useUser } from "src/hooks";
import { T } from "src/locale";
import { changePasswordValidate } from "src/modules/AccountForms";
import { validations } from "src/modules/Validations";
import { showObjectSuccess } from "src/notifications";
import { AccountPart, PartFormReport } from "./AccountPart";

const EMPTY = { current: "", new: "", confirm: "" };

// the signed-in user's own words, once loaded
function useOwnAccount() {
	const { data } = useUser("me");
	return { email: data?.email, username: data?.npmproUsername, name: data?.name };
}

function Strength() {
	const password = useWatch({ name: "new" });
	const account = useOwnAccount();
	return <PasswordStrength password={password} {...account} />;
}

// a change re-checks the repeat once its message may show (useRecheckDependent reads the form around it)
function NewPasswordField() {
	const recheckConfirm = useRecheckDependent("confirm");
	return (
		<PasswordField
			name="new"
			label={<T id="user.new-password" />}
			autoComplete="new-password"
			required
			registerOptions={{ onChange: recheckConfirm }}
			below={<Strength />}
		/>
	);
}

// The own password. With password sign-in off (OIDC only) the form stays: the password is used again when password
// sign-in is turned back on, and the notice says so. The health check (GET /api, polled) tells whether it is off.
function PasswordForm({ onSaved, focusHeading }) {
	const { data: health } = useHealth();
	const heading = useRef(null);
	// after a saved change the focused field went away with the old form: the heading keeps the user's place
	useEffect(() => {
		if (focusHeading) heading.current?.focus({ preventScroll: true });
	}, [focusHeading]);
	const [error, setError] = useState(null);
	const account = useOwnAccount();
	const methods = useAppForm({ defaultValues: EMPTY, validate: changePasswordValidate(validations, account) });
	const { isSubmitting } = methods.formState;
	const onSubmit = async (values) => {
		setError(null);
		try {
			await updateAuth("me", values.new, values.current);
			showObjectSuccess("user", "updated");
			onSaved();
		} catch (err) {
			setError(<ApiErrorContent error={err} />);
		}
	};
	return (
		<HookForm methods={methods} onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
			<PartFormReport id="password" />
			<AccountPart
				id="password"
				icon={Lock}
				heading={<T id="password" />}
				headingRef={heading}
				footer={
					<FormSubmit isLoading={isSubmitting} disabled={isSubmitting}>
						<T id="user.change-password" />
					</FormSubmit>
				}
			>
				<ErrorAlert onClose={() => setError(null)}>{error}</ErrorAlert>
				{health?.password === false ? (
					<div className="mb-3" data-account-password-off="">
						<NoticeAlert variant="info">
							<p className="m-0 font-semibold">
								<T id="account.password-off.title" />
							</p>
							<p className="m-0 text-muted-foreground">
								<T id="account.password-off.text" />
							</p>
						</NoticeAlert>
					</div>
				) : null}
				<NoticeAlert className="mb-3">
					<T id="logout-other-devices" />
				</NoticeAlert>
				<PasswordField
					name="current"
					label={<T id="user.current-password" />}
					autoComplete="current-password"
					required
				/>
				<NewPasswordField />
				<PasswordField
					name="confirm"
					label={<T id="user.confirm-password" />}
					autoComplete="new-password"
					required
				/>
			</AccountPart>
		</HookForm>
	);
}

// After a saved change the form starts again as a new instance: a reset would leave the touched and submitted marks (or
// be undone by the form's own state after the submit handler), so the first key would show a message. The new form
// puts the focus on the part heading (the field that had it is gone, and Radix would fall back to the window).
export function PasswordPart() {
	const [generation, setGeneration] = useState(0);
	return (
		<PasswordForm
			key={generation}
			focusHeading={generation > 0}
			onSaved={() => setGeneration((current) => current + 1)}
		/>
	);
}
