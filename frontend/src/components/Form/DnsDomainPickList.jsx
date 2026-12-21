import { Download } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { ApiErrorContent } from "src/components/ErrorAlert";
import { Button } from "src/components/ui/button";
import { useLoadProviderDomains } from "src/hooks";
import { T } from "src/locale";
import { keepFetched, pickOptions, valuesBody, valuesSignature } from "src/modules/DnsCredentialForms";
import { normalizeDnsDomain } from "src/modules/DnsDomainForms";
import { fetchState, hintIdOf } from "src/modules/FetchDomains";
import { DnsDomainNamesField } from "./DnsDomainNamesField";
import { useReadOnly } from "./HookForm";

// a zone row of the list: the name, and where a zone that is not new already is
function ZoneOption(option) {
	return (
		<span className="flex items-center justify-between gap-3" data-zone-state={option.state}>
			<span className={option.state === "new" ? "wrap-anywhere" : "wrap-anywhere text-muted-foreground"}>
				{option.label}
			</span>
			{option.state === "other" ? (
				<span className="shrink-0 text-sm text-muted-foreground">
					<T id="dns-domains.fetch.other" data={{ credential: option.credentialName ?? "" }} />
				</span>
			) : null}
			{option.state === "here" ? (
				<span className="shrink-0 text-sm text-muted-foreground">
					<T id="dns-domains.fetch.here" />
				</span>
			) : null}
		</span>
	);
}

// the note under the field for what the load answered (a list has none)
function LoadNote({ state, error }) {
	const needs = error?.payload?.error?.message_values?.needs;
	if (state.kind === "not-supported") return <T id="dns-domains.load.unsupported" />;
	if (state.kind === "empty") return <T id="dns-domains.fetch.empty" />;
	if (state.kind === "error") {
		return (
			<>
				<span className="text-destructive">
					<ApiErrorContent error={error} />
				</span>
				{/* the permission hint only for a refused credential; the general one adds the provider's wording */}
				{state.hintId ? (
					<span className="block">
						<T id={state.hintId} />
						{needs && state.hintId === hintIdOf(undefined) ? ` ${needs}` : ""}
					</span>
				) : null}
			</>
		);
	}
	return null;
}

// the cut of a long list, shown under the open list (not an option)
function CutNote({ truncated, hidden }) {
	return (
		<>
			{truncated ? (
				<span className="block">
					<T id="dns-domains.fetch.truncated" />
				</span>
			) : null}
			{hidden > 0 ? (
				<span className="block">
					<T id="dns-domains.load.more" data={{ count: hidden }} />
				</span>
			) : null}
		</>
	);
}

/**
 * The Domains field of the DNS credential window as a pick list: Load domains asks the provider with the values in
 * the window (nothing stored), the zones open as a checklist in the field, and a picked zone is remembered in
 * fetchedRef (a Set of names, read when the window saves).
 *
 * @param {Object}   props
 * @param {Object[]} props.providers   useDnsProviders rows
 * @param {string|number} props.id     "new" or the credential id
 * @param {number}   [props.ownerUserId]
 * @param {Object}   props.fetchedRef  { current: Set<string> }
 * @param {boolean}  [props.autoLoad]  load once when the window is ready (a saved credential opened from Add domains)
 * @param {boolean}  [props.focusOnOpen]  focus the field when the window is ready
 */
export function DnsDomainPickList({
	providers,
	id,
	isNew,
	ownerUserId,
	fetchedRef,
	autoLoad = false,
	focusOnOpen = false,
}) {
	const { getValues, trigger } = useFormContext();
	const [providerId, useIni, oneOfGroup, ini, fieldValues] = useWatch({
		name: ["provider", "useIni", "oneOfGroup", "ini", "fieldValues"],
	});
	const signature = valuesSignature({ provider: providerId, useIni, oneOfGroup, ini, fieldValues });
	const provider = providers.find((p) => p.id === providerId);
	const supported = provider?.listsDomains === true;
	const readOnly = useReadOnly();
	const { mutateAsync, isPending } = useLoadProviderDomains();
	// { signature, answer, error } of the last load; shown only while provider, fields and INI are the loaded ones
	const [loaded, setLoaded] = useState(null);
	const [query, setQuery] = useState("");
	const openRef = useRef(null);
	const running = useRef(false);
	const current = loaded?.signature === signature ? loaded : null;
	const { options, hidden } = pickOptions(current?.answer, query);
	// other values: the names picked from the old list no longer count as the provider's (the list went with them)
	const valuesRef = useRef(signature);
	useEffect(() => {
		if (valuesRef.current === signature) return;
		valuesRef.current = signature;
		fetchedRef.current = new Set();
	}, [signature, fetchedRef]);

	const load = async () => {
		// the button keeps focus while the call runs, so a second click is refused here
		if (running.current) return;
		running.current = true;
		try {
			if (!(await trigger(["provider", "fieldValues", "ini"]))) return;
			const values = getValues();
			const loadedFor = valuesSignature(values);
			try {
				const answer = await mutateAsync(
					valuesBody(
						values,
						id,
						providers.find((p) => p.id === values.provider),
					),
				);
				setLoaded({ signature: loadedFor, answer, error: null });
			} catch (err) {
				setLoaded({ signature: loadedFor, answer: null, error: err });
			}
		} finally {
			running.current = false;
		}
	};

	// a new answer opens the list (the click was the user's action)
	const answer = current?.answer;
	useEffect(() => {
		if (answer?.zones?.length) openRef.current?.();
	}, [answer]);

	// the window opened for the domains: a saved credential that lists zones loads once, else the field is focused
	const loadRef = useRef(load);
	useLayoutEffect(() => {
		loadRef.current = load;
	});
	// once per opening, when the saved credential's provider has arrived: a provider that flips later does not load
	// again
	const startedRef = useRef(false);
	useEffect(() => {
		if (startedRef.current || !providerId) return;
		startedRef.current = true;
		if (autoLoad && supported) loadRef.current();
		else if (focusOnOpen) document.querySelector("#dnsDomains")?.focus();
	}, [autoLoad, focusOnOpen, supported, providerId]);

	const onPicked = (next, previous) => {
		const fetched = keepFetched(fetchedRef.current, next);
		const zones = new Set(
			(current?.answer?.zones ?? [])
				.filter((zone) => zone.state !== "other")
				.map((zone) => normalizeDnsDomain(zone.name).name ?? zone.name),
		);
		for (const name of next) if (!previous.includes(name) && zones.has(name)) fetched.add(name);
		fetchedRef.current = fetched;
	};

	const state = fetchState(current?.answer ?? undefined, current?.error ?? undefined, providerId);
	// no load yet reads as "loading" in fetchState: that is not a note
	const note = current ? <LoadNote state={state} error={current.error} /> : null;
	const hint = (
		<>
			<T id="dns-domains.names.hint" />
			{supported || !providerId ? null : (
				<>
					{" "}
					<T id="dns-domains.load.unsupported" />
				</>
			)}
			{/* stays mounted, so a list that loads or fails is announced */}
			<span role="status" aria-live="polite" className="mt-1 block">
				{isPending ? <T id="dns-domains.load.loading" /> : note}
			</span>
		</>
	);

	return (
		<DnsDomainNamesField
			credentialId={isNew ? null : id}
			ownerUserId={ownerUserId}
			hint={hint}
			options={options}
			loading={isPending}
			footer={
				state.kind === "list" && (state.truncated || hidden > 0) ? (
					<CutNote truncated={state.truncated} hidden={hidden} />
				) : null
			}
			checklist
			openRef={openRef}
			renderOption={ZoneOption}
			onQueryChange={setQuery}
			onPicked={onPicked}
			labelAction={
				supported && !readOnly ? (
					<Button type="button" variant="ghost" size="sm" onClick={load} aria-busy={isPending}>
						<Download aria-hidden="true" />
						<T id="dns-domains.load" />
					</Button>
				) : undefined
			}
		/>
	);
}
