import { useRef, useState } from "react";
import { useFormState, useWatch } from "react-hook-form";
import {
	ApiErrorContent,
	AppModal,
	Button,
	ErrorAlert,
	FormSubmit,
	HasPermission,
	HookForm,
	Loading,
	RequestProgress,
	useAppForm,
	useReadOnly,
	useResetToSaved,
} from "src/components";
import { showRefusedTicks } from "src/components/Form/HostDnsTabParts";
import { KeptObjectsProvider } from "src/context/KeptObjectsContext";
import {
	DirtyTracker,
	useCanManage,
	useCheckAfterSave,
	useIsAdmin,
	useTlsQueriesSettled,
	useUnsavedChangesGuard,
} from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { savedOf } from "src/modules/ApiError";
import EasyModal from "src/modules/easyModal";
import { checkWanted, statesAfterStoredError } from "src/modules/HostDnsAfterSave";
import { ticksOf, withReachChecks } from "src/modules/HostDnsRecords";
import { windowTitleId } from "src/modules/HostForms";
import { keptObjects, withoutKeptObjects } from "src/modules/KeptObjects";
import { MANAGE } from "src/modules/Permissions";
import { sectionAccent } from "src/modules/SectionAccents";
import { getNginxConfigError, NginxConfigErrorMsg, showObjectSuccess } from "src/notifications";
import { sectionIcon } from "src/shell/useNavItems";

const useNoSettleOptions = () => undefined;

function HostEditorForm({ config, data, isClone, isAdmin, savedId, errorMsg, onCloseError, close }) {
	const { isSubmitting } = useFormState();
	const readOnly = useReadOnly();
	const [certificateId, npmproPropagationSeconds] = useWatch({ name: ["certificateId", "npmproPropagationSeconds"] });
	const { Fields, Icon, accent } = config;
	return (
		<>
			<AppModal.Header closeButton={!isSubmitting}>
				<AppModal.Title className="flex items-center gap-2">
					{Icon ? <Icon className={cn("size-5 shrink-0", accent.text)} aria-hidden="true" /> : null}
					<T
						id={windowTitleId({ editing: Boolean(savedId || (data.id && !isClone)), readOnly })}
						tData={{ object: config.object }}
					/>
				</AppModal.Title>
			</AppModal.Header>
			<AppModal.Body>
				<ErrorAlert className="mb-3" onClose={onCloseError}>
					{errorMsg}
				</ErrorAlert>
				<Fields isAdmin={isAdmin} hostId={savedId ?? (isClone ? undefined : data.id)} />
				<RequestProgress
					running={isSubmitting && certificateId === "new"}
					propagationSeconds={npmproPropagationSeconds}
				/>
			</AppModal.Body>
			<AppModal.Footer>
				<Button variant="ghost" onClick={close} disabled={isSubmitting}>
					<T id={readOnly ? "action.close" : "cancel"} />
				</Button>
				<HasPermission section={config.section} permission={MANAGE} hideError>
					<FormSubmit
						labels={config.fieldLabels}
						edit={Boolean(data.id) && !isClone}
						isLoading={isSubmitting}
						disabled={isSubmitting}
					>
						<T id="save" />
					</FormSubmit>
				</HasPermission>
			</AppModal.Footer>
		</>
	);
}

// the form, mounted once the host is loaded and the reads of the TLS tab have settled (useTlsQueriesSettled):
// complete defaultValues from the first render, no reset on a refetch
function HostEditor({ config, id, isClone, isAdmin, data, save, remove, dirtyRef, readOnly, close }) {
	const [defaultValues] = useState(() =>
		config.defaults(isClone ? withoutKeptObjects(data) : data, { isClone, isAdmin }),
	);
	// a clone is a new host: it cannot use what belongs to another user
	const [kept] = useState(() => keptObjects(isClone ? undefined : data));
	// a ticked host record name that still needs "I checked from outside" refuses the save on its box
	const [validate] = useState(() =>
		withReachChecks(config.validateFor?.(data, { isClone }) ?? config.validate, () =>
			intl.formatMessage({ id: "error.host-dns-reach-unconfirmed" }),
		),
	);
	const methods = useAppForm({ defaultValues, validate });
	const resetToSaved = useResetToSaved(methods);
	const [errorMsg, setErrorMsg] = useState(null);
	// set once a new host was saved but its nginx config or the reload failed, so saving again updates it
	const [savedId, setSavedId] = useState(null);

	const checkAfterSave = useCheckAfterSave();
	// the names the server holds now: a new host or a clone has none yet
	const savedNames = useRef(id === "new" || isClone ? null : (data.domainNames ?? []));
	// the names that hold a DNS record row now
	const savedTicks = useRef(
		id === "new" || isClone ? [] : ticksOf(data.npmproDnsRecords, data.domainNames).map((tick) => tick.name),
	);
	// after a save the server stored: the host check runs in the background when the names or the DNS records changed
	const afterSave = (row, request, states = row?.npmproDnsRecords) => {
		if (!config.dnsType || !row?.id) return;
		const after = row.domainNames ?? request?.domainNames;
		const wanted = request?.npmproDnsRecords;
		const names = { isNew: savedNames.current === null, before: savedNames.current, after };
		if (checkWanted({ ...names, ticked: savedTicks.current, wanted })) {
			void checkAfterSave(config.dnsType, row.id, states);
		}
		savedNames.current = after ?? savedNames.current;
		if (Array.isArray(wanted)) {
			savedTicks.current = wanted.filter((entry) => entry.mode !== "wildcard").map((entry) => entry.name);
		}
	};

	const onSubmit = async (values) => {
		setErrorMsg(null);
		let request = null;
		try {
			request = config.payload(values);
			const row = await save({ id: savedId ?? (id === "new" || isClone ? undefined : id), ...request });
			// a ticked name the server refused or failed is named, as the window may close now
			showRefusedTicks(request.npmproDnsRecords, row?.npmproDnsRecords);
			afterSave(row, request);
			const nginxErr = getNginxConfigError(row);
			if (nginxErr === null) {
				showObjectSuccess(config.object, "saved");
				remove();
				return;
			}
			setSavedId(row.id);
			// the changes are saved, only the nginx config needs fixing. Keep the certificate the backend created,
			// otherwise saving again with "new" would request another one
			methods.setValue("certificateId", row.certificateId);
			resetToSaved();
			setErrorMsg(<NginxConfigErrorMsg obj={config.object} nginxErr={nginxErr} />);
		} catch (err) {
			const saved = savedOf(err);
			if (saved) {
				afterSave(saved, request, statesAfterStoredError(request?.npmproDnsRecords));
				// stored, only the nginx reload failed: the next save updates this row instead of creating another one,
				// and keeps the certificate the backend created
				setSavedId(saved.id);
				if (saved.certificateId !== undefined) methods.setValue("certificateId", saved.certificateId);
				resetToSaved();
			}
			// an API refusal (a rate limit field too) shows in this banner as it is: the window's rules equal the server's,
			// so a refusal that passed them is not one the user can fix in one field
			setErrorMsg(<ApiErrorContent error={err} />);
		}
	};

	return (
		<HookForm readOnly={readOnly} methods={methods} onSubmit={onSubmit}>
			<DirtyTracker dirtyRef={dirtyRef} />
			<KeptObjectsProvider value={kept}>
				<HostEditorForm
					config={config}
					data={data}
					isClone={isClone}
					isAdmin={isAdmin}
					savedId={savedId}
					errorMsg={errorMsg}
					onCloseError={() => setErrorMsg(null)}
					close={close}
				/>
			</KeptObjectsProvider>
		</HookForm>
	);
}

function HostEditorWindow({ config, id, isClone, visible, remove }) {
	const { dirtyRef, close } = useUnsavedChangesGuard(remove);
	// a user who may only view the section gets a View window
	const readOnly = !useCanManage(config.section);
	// a non-admin's clone leaves out the raw nginx config
	const isAdmin = useIsAdmin();
	const { data, error } = config.useHost(id);
	const settled = useTlsQueriesSettled(config.useSettleOptions());
	const { mutateAsync: save, isPending: isSaving } = config.useSave();
	// never false again once true: a refetch keeps data (also when it fails), settled is latched
	const ready = Boolean(data) && settled;

	return (
		<AppModal show={visible} onHide={isSaving ? undefined : close} backdrop="static" size="lg">
			{error && <ErrorAlert error={error} className="m-3" />}
			{!(ready || error) && <Loading noLogo />}
			{ready && (
				<HostEditor
					config={config}
					readOnly={readOnly}
					id={id}
					isClone={isClone}
					isAdmin={isAdmin}
					data={data}
					save={save}
					remove={remove}
					dirtyRef={dirtyRef}
					close={close}
				/>
			)}
		</AppModal>
	);
}

/**
 * The create, edit and view window of a host type. One window component per type (nice-modal keys windows by
 * component). The returned function opens it; isClone prefills the create window from the host id (cloneValues
 * empties what must be unique).
 *
 * @param {Object}   config
 * @param {string}   config.object       dead-host, ...: title, toasts and the nginx error text
 * @param {string}   config.section      section of the icon, the accent and the permission (deadHosts, ...)
 * @param {Function} config.useHost      (id) => the host query ("new" gives the empty host)
 * @param {Function} config.useSave      () => the save mutation
 * @param {Function} config.defaults     (data, { isClone, isAdmin }) => the form's values
 * @param {Function} config.validate     (values) => errors
 * @param {Function} [config.validateFor] (data, { isClone }) => validate, for rules that keep a saved value (used
 *                                         instead of validate)
 * @param {Function} config.payload      (values) => the request body
 * @param {Function} config.Fields       ({ isAdmin, hostId }) => the type's tabs
 * @param {Object}   [config.fieldLabels]       field name -> label id for the note next to Save
 * @param {"proxy"|"redirection"|"dead"} [config.dnsType]  the host check type; none: no check after a save (streams)
 * @param {Function} [config.useSettleOptions]  () => more reads the window waits for (useTlsQueriesSettled)
 * @returns {(id: number|string, isClone?: boolean) => void}
 */
export function createHostEditorModal({ useSettleOptions = useNoSettleOptions, ...rest }) {
	const config = { ...rest, useSettleOptions, accent: sectionAccent(rest.section), Icon: sectionIcon(rest.section) };
	const Window = EasyModal.create((props) => <HostEditorWindow config={config} {...props} />);
	return (id, isClone = false) => {
		EasyModal.show(Window, { id, isClone });
	};
}
