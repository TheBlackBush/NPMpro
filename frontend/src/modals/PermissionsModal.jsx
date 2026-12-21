import { useQueryClient } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { Fragment, useState } from "react";
import { useWatch } from "react-hook-form";
import { setPermissions } from "src/api/backend";
import {
	ApiErrorContent,
	AppModal,
	Button,
	ErrorAlert,
	FormSubmit,
	HookForm,
	Loading,
	useAppForm,
} from "src/components";
import { AllowedProxyHostsField } from "src/components/Form/AllowedProxyHostsField";
import { PERMISSION_ROWS, PermissionButtons, VisibilityButtons } from "src/components/Form/PermissionButtons";
import { DirtyTracker, useUnsavedChangesGuard, useUser } from "src/hooks";
import { T } from "src/locale";
import { permissionsPayload, takesAllowedHosts } from "src/modules/AllowedProxyHosts";
import EasyModal from "src/modules/easyModal";
import { isAdmin } from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";

const showPermissionsModal = (id) => {
	EasyModal.show(PermissionsModal, { id });
};

const SECTIONS = ["accessLists", "certificates", "deadHosts", "proxyHosts", "redirectionHosts", "streams"];

const permissionValues = (permissions) => ({
	visibility: permissions?.visibility ?? "user",
	...Object.fromEntries(SECTIONS.map((section) => [section, permissions?.[section] ?? "hidden"])),
	allowedProxyHosts: permissions?.meta?.proxyHostIds ?? [],
});

// the six sections of a user who is no administrator, the allowed hosts right under the Proxy Hosts choice
function SectionFields({ roles }) {
	const [visibility, proxyHosts] = useWatch({ name: ["visibility", "proxyHosts"] });
	return PERMISSION_ROWS.map(([section, labelId]) => (
		<Fragment key={section}>
			<PermissionButtons name={section} legend={<T id={labelId} />} />
			{section === "proxyHosts" && takesAllowedHosts({ visibility, proxyHosts }, roles) ? (
				<AllowedProxyHostsField />
			) : null}
		</Fragment>
	));
}

const PermissionsModal = EasyModal.create(({ id, visible, remove }) => {
	const { dirtyRef, close } = useUnsavedChangesGuard(remove);
	const queryClient = useQueryClient();
	const [errorMsg, setErrorMsg] = useState(null);
	const { data, isPending, error } = useUser(id);
	// no validation: every value comes from the buttons
	const methods = useAppForm({
		defaultValues: permissionValues(null),
		values: data ? permissionValues(data.permissions) : undefined,
	});
	const { isSubmitting } = methods.formState;

	const onSubmit = async (values) => {
		setErrorMsg(null);
		try {
			await setPermissions(id, permissionsPayload(values, data.roles));
			showObjectSuccess("user", "updated");
			remove();
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: ["users"] }),
				queryClient.invalidateQueries({ queryKey: ["user"] }),
			]);
		} catch (err) {
			setErrorMsg(<ApiErrorContent error={err} />);
		}
	};

	return (
		<AppModal show={visible} onHide={isSubmitting ? undefined : close} backdrop="static">
			{error && <ErrorAlert error={error} className="m-3" />}
			{isPending && <Loading noLogo />}
			{data && (
				<HookForm methods={methods} onSubmit={onSubmit}>
					<DirtyTracker dirtyRef={dirtyRef} />
					<AppModal.Header closeButton={!isSubmitting}>
						<AppModal.Title className="flex items-center gap-2">
							<Users className="size-5 shrink-0" aria-hidden="true" />
							<T id="user.set-permissions" data={{ name: data?.name }} />
						</AppModal.Title>
					</AppModal.Header>
					<AppModal.Body>
						<ErrorAlert onClose={() => setErrorMsg(null)}>{errorMsg}</ErrorAlert>
						<VisibilityButtons name="visibility" />
						{isAdmin(data.roles) ? null : <SectionFields roles={data.roles} />}
					</AppModal.Body>
					<AppModal.Footer>
						<Button variant="ghost" onClick={close} disabled={isSubmitting}>
							<T id="cancel" />
						</Button>
						<FormSubmit className="ms-auto" edit={true} isLoading={isSubmitting} disabled={isSubmitting}>
							<T id="save" />
						</FormSubmit>
					</AppModal.Footer>
				</HookForm>
			)}
		</AppModal>
	);
});

export { showPermissionsModal };
