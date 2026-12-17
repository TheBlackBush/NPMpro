import { useState } from "react";
import { useController } from "react-hook-form";
import { Combobox } from "src/components/Combobox";
import { ApiErrorContent } from "src/components/ErrorAlert";
import { useProxyHosts } from "src/hooks";
import { intl, T } from "src/locale";
import { allowedHostLabel, allowedHostOptions } from "src/modules/AllowedProxyHosts";
import { FieldMessage } from "./FieldMessage";
import { FormField } from "./FormField";

/**
 * The proxy hosts of other owners a user may use too, as a searchable checklist with the chosen ones as chips (the
 * field holds their ids)
 *
 * @param {Object} props
 * @param {string} [props.name]
 */
export function AllowedProxyHostsField({ name = "allowedProxyHosts" }) {
	const { field } = useController({ name });
	const { data: hosts, isPending, isError, error } = useProxyHosts();
	const [query, setQuery] = useState("");
	const { options, hidden } = allowedHostOptions(hosts, query);
	return (
		<FormField
			id={name}
			label={<T id="permissions.allowed-proxy-hosts" />}
			hint={<T id="permissions.allowed-proxy-hosts.hint" />}
		>
			{(control) => (
				<>
					<Combobox
						{...control}
						ref={field.ref}
						name={name}
						multiple
						checklist
						// the options already answer the query (a long list is cut)
						filter={false}
						options={options}
						loading={isPending}
						value={field.value}
						onChange={field.onChange}
						onBlur={field.onBlur}
						onQueryChange={setQuery}
						chipLabel={(id) => allowedHostLabel(hosts, id)}
						placeholder={intl.formatMessage({ id: "permissions.allowed-proxy-hosts.placeholder" })}
						footer={
							hidden > 0 ? <T id="permissions.allowed-proxy-hosts.more" data={{ count: hidden }} /> : null
						}
					/>
					{isError ? (
						<FieldMessage>
							<ApiErrorContent error={error} />
						</FieldMessage>
					) : null}
				</>
			)}
		</FormField>
	);
}
