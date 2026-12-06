import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FormProvider, get, useForm, useFormContext, useFormState } from "react-hook-form";
import { useModalFrame } from "src/components/AppModal";
import {
	commitPendingEntries,
	errorPaths,
	fieldPaths,
	formResolver,
	resetOptionsOf,
	rowErrorPaths,
	setIn,
	withHandSetErrors,
} from "src/modules/HookForm";
import { firstErrorOf } from "src/modules/ModalTabs";

const FieldOrderContext = createContext([]);
// a window opened by a user who may only view: its tabs disable their fields and nothing is saved
const ReadOnlyContext = createContext(false);
// the ModalTabs of the form: { current: { tabs, open(id, then) } | null }, so the first error's tab opens
const FormTabsContext = createContext(null);
// HookForm's refused-save handler: a caller that checks the form (a submit, useBlockedSave) hands it the errors, so the
// first error is focused after the render that shows the messages and opens a collapsed part holding one
const RefusedContext = createContext(null);
// the last refused save of the form: { count, errors }, count rising with each refusal (a submit or a click on a
// blocked Save); a collapsed part opens in the render that sees a new count (useOpenOnRefusedSave)
const NO_REFUSAL = Object.freeze({ count: 0, errors: {} });
const RefusalContext = createContext(NO_REFUSAL);
// the fields holding typed text that is not a value yet: { entries: Set, setPending(name, on) } | null, and the set
// of their names
const PendingRegistryContext = createContext(null);
const NO_PENDING = new Set();
const PendingNamesContext = createContext(NO_PENDING);
// the controls that stand for fields without a control on the page (fields in a closed popover): field path (dots,
// "npmproServers.0.weight") -> element, focused by a refused save instead
const FocusTargetsContext = createContext(null);
const LIST_INDEX = /\[(?<index>\d+)\]/gu;

/**
 * useForm for the app's forms: the window's validate function (values => errors of translated messages; the newest
 * one, so it may use data loaded later) as the resolver; an error shows once its field was left and then follows each
 * change, after a save every error shows (onTouched, reValidate onChange); HookForm focuses the first error in the
 * form's field order. A field whose message depends on another one is re-checked with useRecheckDependent.
 *
 * @param   {Object}   options
 * @param   {Object}   options.defaultValues  every field of the form, none undefined (isDirty compares with them)
 * @param   {Object}   [options.values]       loaded values (a query's data): they become the defaultValues once
 *                                            they arrive (and whenever they change)
 * @param   {Function} [options.validate]     (values) => errors
 * @param   {string}   [options.mode]         when the first error shows: onTouched (default) or onSubmit, for a form
 *                                            that opens with the focus in an empty required field
 * @param   {boolean}  [options.keepEdits]    when new values arrive or reset() runs, keep the fields the user
 *                                            already changed (default); false: every field takes the new values
 *                                            (as a Settings section shows the saved settings again after its save,
 *                                            or a code form empties its field after a refused code) and the form
 *                                            stays submitted unless reset says otherwise
 * @returns {Object}   useForm's methods
 */
function useAppForm({ defaultValues, values, validate, keepEdits = true, mode = "onTouched" }) {
	const validateRef = useRef(validate);
	// before any event handler runs, so the resolver always uses the validate of the last render
	useLayoutEffect(() => {
		validateRef.current = validate;
	}, [validate]);
	const [resolver] = useState(() => formResolver((formValues) => validateRef.current?.(formValues) ?? {}));
	return useForm({
		defaultValues,
		values,
		resetOptions: resetOptionsOf(keepEdits),
		resolver,
		mode,
		reValidateMode: "onChange",
		// HookForm focuses the first error in field order; React Hook Form's own focus follows registration order,
		// where fields with register() come before controllers
		shouldFocusError: false,
	});
}

/**
 * The fields of the form around the caller, in form order (HookForm's fieldOrder or its defaultValues)
 *
 * @returns {string[]}
 */
function useFieldOrder() {
	return useContext(FieldOrderContext);
}

/**
 * Re-checks a field whose message depends on another field (a repeat field, the credential of a DNS provider): call
 * the returned function from the other field's change handler (register's onChange option, or after field.onChange
 * in a controller). It triggers name only when name's message may already show: name was left, has a message, or a
 * save was tried. So leaving the other field (Tab to name) shows nothing on name yet. React Hook Form's deps option
 * is not used, as it also fires when the other field is left (blur), before name was visited.
 *
 * @param   {string}   name  the dependent field
 * @returns {Function} () => void
 */
function useRecheckDependent(name) {
	const { trigger, getFieldState } = useFormContext();
	// read during render, so this component re-renders when they change (React Hook Form's subscription)
	const formState = useFormState({ name, exact: true });
	const { isSubmitted } = formState;
	const { isTouched, error } = getFieldState(name, formState);
	return () => {
		if (isTouched || error || isSubmitted) void trigger(name);
	};
}

/**
 * The message a field shows (React Hook Form's errors: once the field was left, or after a save was tried), for the
 * form layer's fields; nested names work too ("fieldValues.token")
 *
 * @param   {string} name
 * @returns {string|null}
 */
function useFieldError(name) {
	// only this field's errors are read, so the field re-renders when its error changes, not on its dirty, touched or
	// validating state (React Hook Form subscribes to what is read from formState)
	const { errors } = useFormState({ name, exact: true });
	return get(errors, name)?.message ?? null;
}

/**
 * Whether the form around the caller is read-only (HookForm's readOnly): a View window
 *
 * @returns {boolean}
 */
function useReadOnly() {
	return useContext(ReadOnlyContext);
}

/**
 * The tabs of the form around the caller (its ModalTabs registers here), for focusFirstError
 *
 * @returns {{ current: Object|null }|null}  null outside a HookForm
 */
function useFormTabs() {
	return useContext(FormTabsContext);
}

/**
 * For a field that holds typed text before it becomes a value (the domain names: text without Enter). ref.current
 * is set by the field to a function that commits the text and returns the refused parts; a save calls it first, so
 * typed text is saved too, and refused text refuses the save with messageOf(refused) on the field. setPending(true)
 * while text is typed: the save button is available then even in an unchanged form, and closing the window asks
 * before the text is lost.
 *
 * @param   {string}   name       the field
 * @param   {Function} messageOf  (refused: string[]) => the field's message
 * @returns {{ ref: { current: Function|null }, setPending: Function }}
 */
function usePendingEntry(name, messageOf) {
	const registry = useContext(PendingRegistryContext);
	const ref = useRef(null);
	const messageRef = useRef(messageOf);
	useLayoutEffect(() => {
		messageRef.current = messageOf;
	});
	useEffect(() => {
		if (!registry) return;
		const entry = {
			name,
			commit: () => ref.current?.() ?? [],
			messageOf: (refused) => messageRef.current(refused),
		};
		registry.entries.add(entry);
		return () => {
			registry.entries.delete(entry);
			registry.setPending(name, false);
		};
	}, [registry, name]);
	const setPending = useCallback((on) => registry?.setPending(name, on), [registry, name]);
	return { ref, setPending };
}

/**
 * The fields of the form around the caller that hold typed text not yet taken as a value (usePendingEntry)
 *
 * @returns {Set<string>}
 */
function usePendingEntries() {
	return useContext(PendingNamesContext);
}

/**
 * Makes an element stand for fields that have no control on the page while it is closed (the options of a server in
 * a popover): a refused save whose first error is one of them focuses the element. Returns the element's ref.
 *
 * @param   {string[]} paths  the fields (dots: "locations.2.npmproLbWeight")
 * @returns {Function} the ref callback
 */
function useFocusTarget(paths) {
	const targets = useContext(FocusTargetsContext);
	const key = paths.join("|");
	return useCallback(
		(element) => {
			if (!(targets && element)) return;
			const names = key.split("|");
			for (const name of names) targets.set(name, element);
			return () => {
				for (const name of names) if (targets.get(name) === element) targets.delete(name);
			};
		},
		[targets, key],
	);
}

/**
 * The focus targets of the form around the caller (useFocusTarget), for focusFirstError
 *
 * @returns {Map|null}  null outside a HookForm
 */
function useFocusTargets() {
	return useContext(FocusTargetsContext);
}

/**
 * Focuses the first field with an error in field order: a field on another tab opens that tab first (ModalTabs,
 * also a tab in its More menu), then setFocus; a field without a control on the page focuses the element that stands
 * for it (useFocusTarget)
 *
 * @param {Object}   errors              React Hook Form's errors
 * @param {string[]} order               useFieldOrder()
 * @param {Function} setFocus            React Hook Form's setFocus
 * @param {Object}   [where]
 * @param {Object}   [where.tabs]        useFormTabs().current: the form's ModalTabs, null without tabs
 * @param {Map}      [where.targets]     the form's focus targets (useFocusTarget)
 */
function focusFirstError(errors, order, setFocus, { tabs = null, targets = null } = {}) {
	const first = firstErrorOf(errors, order, tabs?.tabs);
	if (!first) return;
	const focus = () => {
		const before = document.activeElement;
		setFocus(first.path);
		// setFocus does nothing for a field whose control is not on the page
		if (document.activeElement === before) targets?.get(first.path.replaceAll(LIST_INDEX, ".$<index>"))?.focus();
	};
	if (first.tabId === null) focus();
	else tabs.open(first.tabId, focus);
}

/**
 * For a form's blocked Save: a click is a refused save after a check of the whole form (handleSubmit, which saves
 * nothing here). The check's errors show, merged with the errors on screen it does not make (set with setError: refused
 * typed text, a refused upload, a server error), which stay. Only the fields left so far show a message, so the
 * messages on screen may not hold the first one in the page (a DNS Provider not touched yet on an earlier tab); the
 * check finds it. Inside a HookForm the refusal
 * counts (a collapsed part with one of the errors opens, useOpenOnRefusedSave) and the first error in tab and field
 * order is focused after that render; outside one it is focused at once. A form that only holds errors set by hand
 * stays refused.
 *
 * @returns {Function} (shown) => void, shown: the form's errors on screen (useFormState)
 */
function useBlockedSave() {
	const { handleSubmit, setError, setFocus } = useFormContext();
	const order = useFieldOrder();
	const tabs = useFormTabs();
	const refuse = useContext(RefusedContext);
	const targets = useFocusTargets();
	return (shown) => {
		const refuseWith = (checked) => {
			const { errors, kept } = withHandSetErrors(checked, shown);
			if (errorPaths(errors).length === 0) return;
			// the check replaced the form's errors: the ones set by hand go back on their fields
			for (const [path, error] of kept) setError(path, error);
			if (refuse) refuse({ errors });
			else focusFirstError(errors, order, setFocus, { tabs: tabs?.current, targets });
		};
		void handleSubmit(
			() => refuseWith({}),
			(errors) => refuseWith(errors),
		)();
	};
}

/**
 * For a button that is blocked while a message shows (the Settings save bar): a click is a refused save after a check
 * of the whole form (useBlockedSave) with the errors on screen now
 *
 * @returns {Function} () => void, for onBlockedClick
 */
function useFocusFirstError() {
	const { errors } = useFormState();
	const blockedSave = useBlockedSave();
	return () => blockedSave(errors);
}

/**
 * The last refused save of the form around the caller (a submit or a click on its blocked Save): count rises with
 * each one, errors are the ones it was refused with
 *
 * @returns {{ count: number, errors: Object }}  count 0 outside a HookForm or before a refusal
 */
function useRefusal() {
	return useContext(RefusalContext);
}

/**
 * After a save that keeps the window open (saved, but the nginx config needs fixing): call the returned function
 * inside the save handler once the save succeeded (the API answered), not before it and not when it failed. It
 * arms the reset; once handleSubmit has settled (isSubmitting drops), the current values become the starting values
 * (nothing to save, no messages, no refused save); list rows keep their keys. React Hook Form marks the form
 * submitted when handleSubmit ends, so the reset waits for that (the documented reset after a submit).
 *
 * @param   {Object}   methods  useAppForm's result
 * @returns {Function} () => void
 */
function useResetToSaved(methods) {
	const [pending, setPending] = useState(false);
	const { isSubmitting } = useFormState({ control: methods.control });
	useEffect(() => {
		if (!pending || isSubmitting) return;
		setPending(false);
		methods.reset(methods.getValues(), { keepValues: true });
	}, [pending, isSubmitting, methods]);
	return () => setPending(true);
}

/**
 * The checks of a list (useFieldArray) after a change that concerns more than one row. afterRemove: the rows
 * shifted, so before a save was tried the list's messages go (they come back once a field is left), after a refused
 * save the list is checked again. recheckRows(field): a value the other rows are compared with changed (a duplicate
 * path or username), so the rows showing a message for that field are checked again.
 *
 * @param   {string} name  the list
 * @returns {{ afterRemove: Function, recheckRows: Function }}
 */
function useListRecheck(name) {
	const { trigger, clearErrors, getFieldState } = useFormContext();
	// isSubmitted and the list's errors are read during render: useFormState only updates (and re-renders the caller
	// for) the keys its proxy saw read in a render, so a first read inside a handler would see a stale snapshot
	const formState = useFormState({ name });
	const { isSubmitted } = formState;
	const listError = getFieldState(name, formState).error;
	return {
		afterRemove: () => {
			if (isSubmitted) void trigger(name);
			else clearErrors(name);
		},
		recheckRows: (field) => {
			const paths = rowErrorPaths(listError, name, field);
			if (paths.length > 0) void trigger(paths);
		},
	};
}

/**
 * The <form> of a React Hook Form form (action "#", noValidate, the submit stays inside) with the methods for
 * useFormContext; a refused save focuses the first error. A second submit (Enter again) while a save runs is
 * ignored, as React Hook Form does not block it.
 *
 * @param {Object}   props
 * @param {Object}   props.methods       useAppForm's result
 * @param {Function} props.onSubmit      async (values) => void, the save (isSubmitting lasts until it settles)
 * @param {string[]} [props.fieldOrder]  the fields in form order, when the defaultValues' order differs; read once,
 *                                      on the first render (as the defaultValues' order)
 * @param {string}   [props.className]   of the <form>
 * @param {boolean}  [props.readOnly]    a View window: TabPane disables the fields (a disabled fieldset), the
 *                                      comboboxes read useReadOnly, and a submit saves nothing
 * @param {*}        props.children
 */
function HookForm({ methods, onSubmit, fieldOrder, className, readOnly = false, children }) {
	const [order] = useState(() => fieldOrder ?? fieldPaths(methods.formState.defaultValues));
	// directly inside a window (around its header, body and footer): a flex column capped at the content box, so on a
	// phone (full screen window, fixed height) the header and footer stay put and the window body scrolls
	const frame = useModalFrame();
	const submitting = useRef(false);
	const tabsRef = useRef(null);
	// a refused save focuses the first error once the page shows the messages (a list row with an error opens then).
	// The errors are the ones handleSubmit hands to onInvalid: methods.formState is a snapshot of the root's state,
	// which React Hook Form only updates for the keys the root read during render
	const [refused, setRefused] = useState(NO_REFUSAL);
	const [refuse] = useState(
		() =>
			({ errors }) =>
				setRefused((last) => ({ count: last.count + 1, errors })),
	);
	const [targets] = useState(() => new Map());
	useLayoutEffect(() => {
		if (refused.count > 0)
			focusFirstError(refused.errors, order, methods.setFocus, { tabs: tabsRef.current, targets });
	}, [refused, methods, order, targets]);
	const [pendingNames, setPendingNames] = useState(NO_PENDING);
	const [pending] = useState(() => ({
		entries: new Set(),
		setPending: (name, on) =>
			setPendingNames((names) => {
				if (names.has(name) === on) return names;
				const next = new Set(names);
				if (on) next.add(name);
				else next.delete(name);
				return next;
			}),
	}));
	return (
		<FormProvider {...methods}>
			<RefusedContext.Provider value={refuse}>
				<RefusalContext.Provider value={refused}>
					<FocusTargetsContext.Provider value={targets}>
						<FieldOrderContext.Provider value={order}>
							<FormTabsContext.Provider value={tabsRef}>
								<PendingRegistryContext.Provider value={pending}>
									<PendingNamesContext.Provider value={pendingNames}>
										<ReadOnlyContext.Provider value={readOnly}>
											<form
												className={
													frame
														? ["flex min-h-0 flex-1 flex-col", className]
																.filter(Boolean)
																.join(" ")
														: className
												}
												action="#"
												noValidate
												onSubmit={(event) => {
													event.stopPropagation();
													if (readOnly || submitting.current) {
														event.preventDefault();
														return;
													}
													// typed text becomes a value first (the Save button keeps the focus in the field, so its
													// blur never committed it); refused text stops the save with a message on its field
													const typed = commitPendingEntries(pending.entries);
													if (typed) {
														event.preventDefault();
														const error = { type: "pending", message: typed.message };
														methods.setError(typed.name, error);
														focusFirstError(
															setIn({}, typed.name, error),
															order,
															methods.setFocus,
															{ tabs: tabsRef.current, targets },
														);
														return;
													}
													submitting.current = true;
													void methods
														.handleSubmit(onSubmit, (errors) => refuse({ errors }))(event)
														.finally(() => {
															submitting.current = false;
														});
												}}
											>
												{children}
											</form>
										</ReadOnlyContext.Provider>
									</PendingNamesContext.Provider>
								</PendingRegistryContext.Provider>
							</FormTabsContext.Provider>
						</FieldOrderContext.Provider>
					</FocusTargetsContext.Provider>
				</RefusalContext.Provider>
			</RefusedContext.Provider>
		</FormProvider>
	);
}

export {
	focusFirstError,
	HookForm,
	useAppForm,
	useBlockedSave,
	useFieldError,
	useFieldOrder,
	useFocusFirstError,
	useFocusTarget,
	useFocusTargets,
	useFormTabs,
	useListRecheck,
	usePendingEntries,
	usePendingEntry,
	useReadOnly,
	useRecheckDependent,
	useRefusal,
	useResetToSaved,
};
