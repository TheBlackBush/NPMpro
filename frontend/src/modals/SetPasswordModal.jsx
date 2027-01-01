import { Users } from "lucide-react";
import { useState } from "react";
import { useWatch } from "react-hook-form";
import { updateAuth } from "src/api/backend";
import { ApiErrorContent, AppModal, Button, ErrorAlert, FormSubmit, NoticeAlert } from "src/components";
import { HookForm, PasswordField, PasswordStrength, useAppForm } from "src/components/Form";
import { T } from "src/locale";
import { setPasswordValidate } from "src/modules/AccountForms";
import EasyModal from "src/modules/easyModal";
import { validations } from "src/modules/Validations";
import { showObjectSuccess } from "src/notifications";

const showSetPasswordModal = (user) => {
	EasyModal.show(SetPasswordModal, { user });
};

function Strength({ account }) {
	const password = useWatch({ name: "new" });
	return <PasswordStrength password={password} {...account} />;
}

const SetPasswordModal = EasyModal.create(({ user, visible, remove }) => {
	const [error, setError] = useState(null);
	const account = { email: user.email, username: user.npmproUsername, name: user.name };
	const methods = useAppForm({ defaultValues: { new: "" }, validate: setPasswordValidate(validations, account) });
	const { isSubmitting } = methods.formState;

	const onSubmit = async (values) => {
		setError(null);
		try {
			await updateAuth(user.id, values.new);
			showObjectSuccess("user", "updated");
			remove();
		} catch (err) {
			setError(<ApiErrorContent error={err} />);
		}
	};

	return (
		<AppModal size="sm" show={visible} onHide={isSubmitting ? undefined : remove} backdrop="static">
			<HookForm methods={methods} onSubmit={onSubmit}>
				<AppModal.Header closeButton={!isSubmitting}>
					<AppModal.Title className="flex items-center gap-2">
						<Users className="size-5 shrink-0" aria-hidden="true" />
						<T id="user.set-password" />
					</AppModal.Title>
				</AppModal.Header>
				<AppModal.Body>
					<ErrorAlert onClose={() => setError(null)}>{error}</ErrorAlert>
					<NoticeAlert className="mb-3">
						<T id="logout-other-devices" />
					</NoticeAlert>
					<PasswordField
						name="new"
						label={<T id="user.new-password" />}
						autoComplete="new-password"
						required
						below={<Strength account={account} />}
					/>
				</AppModal.Body>
				<AppModal.Footer>
					<Button variant="ghost" onClick={remove} disabled={isSubmitting}>
						<T id="cancel" />
					</Button>
					<FormSubmit className="ms-auto" isLoading={isSubmitting} disabled={isSubmitting}>
						<T id="save" />
					</FormSubmit>
				</AppModal.Footer>
			</HookForm>
		</AppModal>
	);
});

export { showSetPasswordModal };
