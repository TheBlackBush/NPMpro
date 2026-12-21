import { useController } from "react-hook-form";
import { Combobox } from "src/components/Combobox";
import { useDnsDomains } from "src/hooks";
import { intl, T } from "src/locale";
import { displayDomain, normalizeDnsDomain, storedForm, takenNames } from "src/modules/DnsDomainForms";
import { FormField } from "./FormField";
import { usePendingEntry, useReadOnly } from "./HookForm";

const EXPAND = ["credential"];
const refusedMessage = (refused) =>
	intl.formatMessage({ id: "error.dns-domain-invalid" }, { domain: refused.join(", ") });
const TAKEN_CHIP = "border-destructive text-destructive";

/**
 * The DNS domains of a credential as chips: each entry is checked as typed (normalizeDnsDomain) and stored in its
 * stored form; a name the owner keeps on another credential is marked, and the form's rule refuses the save for it.
 * With options (the provider's zones) it is a pick list: checklist and openRef go to the Combobox, labelAction sits
 * at the end of the label row, onPicked(next, previous) runs after a change of the names.
 */
export function DnsDomainNamesField({
	name = "domains",
	id = "dnsDomains",
	label,
	hint,
	credentialId,
	ownerUserId,
	options,
	loading,
	checklist,
	openRef,
	footer,
	emptyText,
	labelAction,
	renderOption,
	onQueryChange,
	onPicked,
}) {
	const { field, fieldState } = useController({ name });
	const pending = usePendingEntry(name, refusedMessage);
	const readOnly = useReadOnly();
	const { data: domains } = useDnsDomains(EXPAND);
	const values = field.value ?? [];
	const taken = takenNames(values, { credentialId, ownerUserId, domains });
	return (
		<FormField
			id={id}
			label={label ?? <T id="dns-domains.names" />}
			hint={hint ?? <T id="dns-domains.names.hint" />}
			error={fieldState.error?.message ?? null}
			labelAction={labelAction}
		>
			{(control) => (
				<Combobox
					{...control}
					ref={field.ref}
					name={name}
					multiple
					creatable
					disabled={readOnly}
					isValidNew={(text) => !normalizeDnsDomain(text).error}
					options={options}
					loading={loading}
					checklist={checklist}
					openRef={openRef}
					footer={footer}
					emptyText={emptyText}
					renderOption={renderOption}
					// the options already answer the query (the pick list cuts them), so they are listed as given
					filter={options === undefined}
					value={values}
					onBlur={field.onBlur}
					commitRef={pending.ref}
					onQueryChange={(text) => {
						pending.setPending(text.trim() !== "");
						onQueryChange?.(text);
					}}
					placeholder={intl.formatMessage({ id: "dns-domains.names.placeholder" })}
					chipClassName={(entry) => (taken.has(entry) ? TAKEN_CHIP : undefined)}
					chipLabel={displayDomain}
					chipProps={(entry) => ({
						// the stored (ASCII) form of a name shown in Unicode
						title: displayDomain(entry) === entry ? undefined : entry,
						...(taken.has(entry)
							? {
									"data-dns-domain-taken": "",
									srText: intl.formatMessage(
										{ id: "dns-domains.taken-chip" },
										{ credential: taken.get(entry) },
									),
								}
							: {}),
					})}
					onChange={(next) => {
						const stored = storedForm(next);
						field.onChange(stored);
						onPicked?.(stored, values);
					}}
				/>
			)}
		</FormField>
	);
}
