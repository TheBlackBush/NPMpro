import { useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { intl, T } from "src/locale";
import { applyChanges } from "src/modules/HookForm";
import {
	BLOCKED_MESSAGE,
	firstServerReset,
	lbResetByPort,
	serverBadges,
	serversBlocked,
} from "src/modules/UpstreamServers";
import { TextField } from "./FormField";
import { useListRecheck } from "./HookForm";
import { ServerOptionsMenu, useServerOptionError } from "./ServerOptionsMenu";
import {
	FirstServerNotes,
	firstServerNames,
	optionErrorId,
	STREAM_SERVER_GRID,
	useFirstServer,
	useRecheckActive,
} from "./UpstreamServersFields";

/**
 * The forward host and port of a stream and the first server's options menu: one row from the sm breakpoint, stacked
 * on phones. A port change to $server_port (a stream that takes no extra servers) sets back what it cannot keep: the
 * extra servers, the method and the first server's options, with a notice under the port.
 *
 * @param {Object} props
 * @param {string} [props.className]  of the row (the window passes its bottom margin)
 */
export function StreamForwardFields({ className }) {
	const { getValues, setValue, setFocus, trigger } = useFormContext();
	const [host, port] = useWatch({ name: ["forwardingHost", "forwardingPort"] });
	const blocked = serversBlocked({ host, port }, "stream");
	const firstNames = firstServerNames("");
	const firstServer = useFirstServer("");
	const optionError = useServerOptionError(firstNames);
	const errorId = optionErrorId("host");
	const recheckActive = useRecheckActive("", "stream");
	// the extra servers are compared with the first server (a duplicate)
	const { recheckRows } = useListRecheck("npmproServers");
	const [resetNotice, setResetNotice] = useState(false);

	const onPort = (event) => {
		const reset = lbResetByPort(getValues(), event.target.value);
		setResetNotice(Object.keys(reset).length > 0);
		applyChanges(setValue, reset);
		recheckRows("host");
	};

	// a cu_ or $ host keeps the first server's options (a typo is not a reason to lose them); while one differs from
	// its default the menu stays, to set them back
	const onResetOptions = () => {
		applyChanges(setValue, firstServerReset(getValues()));
		void trigger(Object.values(firstNames));
		// the menu goes with the last option that differed
		setFocus("forwardingHost");
	};
	const showMenu = !blocked || serverBadges(firstServer).length > 0;

	return (
		<div className={className}>
			<div className={STREAM_SERVER_GRID}>
				<TextField
					className="mb-0"
					name="forwardingHost"
					label={<T id="stream.forward-host" />}
					type="text"
					required
					placeholder={intl.formatMessage({ id: "stream.forward-host.placeholder" })}
					registerOptions={{ onChange: () => recheckRows("host") }}
				/>
				<TextField
					className="mb-0"
					name="forwardingPort"
					label={<T id="host.forward-port" />}
					type="text"
					maxLength={12}
					placeholder={intl.formatMessage({ id: "form.example" }, { example: "8081" })}
					registerOptions={{ onChange: onPort }}
				/>
				<div className="flex flex-col gap-2">
					{/* as high as a field label and its gap, so the button sits level with the inputs */}
					<span aria-hidden="true" className="invisible hidden font-medium text-sm leading-snug sm:block">
						.
					</span>
					{showMenu ? (
						<ServerOptionsMenu
							names={firstNames}
							label={intl.formatMessage({ id: "upstream.server-options.row" }, { number: 1 })}
							idSuffix="host"
							errorId={optionError ? errorId : undefined}
							onActiveChange={recheckActive}
							blockedMessage={blocked ? intl.formatMessage({ id: BLOCKED_MESSAGE[blocked] }) : undefined}
							onReset={onResetOptions}
						/>
					) : null}
				</div>
			</div>
			{/* under the whole row: the port column is too narrow for the sentence */}
			{resetNotice ? (
				<p className="mt-1 text-sm text-warning">
					<T id="stream.forward-port.servers-reset" />
				</p>
			) : null}
			<FirstServerNotes server={firstServer} error={optionError} errorId={errorId} kind="stream" />
		</div>
	);
}
