import { useState } from "react";
import { ApiErrorContent, AppModal, Button, ChoiceGroup, ErrorAlert } from "src/components";
import { useApplyDdnsSuggestions, useDdnsProviders, useDnsCredentials } from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { IP_VERSIONS } from "src/modules/DdnsForms";
import { keepAllCredentials, keepAllIpVersions, keepAllOutcome, keepAllPayload } from "src/modules/DdnsSuggestions";
import EasyModal from "src/modules/easyModal";
import { sectionAccent } from "src/modules/SectionAccents";
import { showSuccess } from "src/notifications";
import { sectionIcon } from "src/shell/useNavItems";

const accent = sectionAccent("certificates");
const Icon = sectionIcon("certificates");

/** The window of Keep all updated: rows are the suggestions the list showed (camelCase) */
const showDdnsKeepAllModal = (rows) => {
	EasyModal.show(DdnsKeepAllModal, { rows });
};

/**
 * Which DNS credential each host name uses, the IP version of the records (what every provider takes, IPv4 first) and
 * one request that adds them all. A name that failed or is no longer a suggestion is listed and the window stays.
 */
const DdnsKeepAllModal = EasyModal.create(({ rows, visible, remove }) => {
	const { data: credentials } = useDnsCredentials();
	const { data: providers } = useDdnsProviders();
	const { mutateAsync: apply, isPending } = useApplyDdnsSuggestions();
	const [ipVersion, setIpVersion] = useState("ipv4");
	const [errorMsg, setErrorMsg] = useState(null);
	const [outcome, setOutcome] = useState(null);
	const versions = keepAllIpVersions(rows, credentials, providers);
	const chosen = versions.includes(ipVersion) ? ipVersion : versions[0];

	const confirm = async () => {
		setErrorMsg(null);
		try {
			const done = keepAllOutcome(await apply(keepAllPayload(rows, chosen)));
			if (done.added > 0) {
				showSuccess(intl.formatMessage({ id: "ddns.keep-all.done" }, { count: done.added }));
			}
			if (done.failed.length === 0 && done.skipped === 0) remove();
			else setOutcome(done);
		} catch (err) {
			setErrorMsg(<ApiErrorContent error={err} />);
		}
	};

	return (
		<AppModal size="sm" show={visible} onHide={isPending ? undefined : remove} backdrop="static" data-ddns-keep-all>
			<AppModal.Header closeButton={!isPending}>
				<AppModal.Title className="flex items-center gap-2">
					{Icon ? <Icon className={cn("size-5 shrink-0", accent.text)} aria-hidden="true" /> : null}
					{outcome ? (
						<T
							id="ddns.keep-all.result-title"
							data={{ added: outcome.added, notAdded: outcome.failed.length + outcome.skipped }}
						/>
					) : (
						<T id="ddns.keep-all.title" data={{ count: rows.length }} />
					)}
				</AppModal.Title>
			</AppModal.Header>
			<AppModal.Body>
				<ErrorAlert onClose={() => setErrorMsg(null)}>{errorMsg}</ErrorAlert>
				{outcome ? (
					<div className="flex flex-col gap-2 text-sm" data-ddns-keep-all-result>
						{outcome.failed.length > 0 ? (
							<>
								<T id="ddns.keep-all.failed" data={{ count: outcome.failed.length }} />
								<ul className="flex flex-col gap-1">
									{outcome.failed.map((entry) => (
										<li key={entry.name}>
											<span className="font-medium wrap-anywhere">{entry.name}</span>
											<span className="block text-muted-foreground">{entry.message}</span>
										</li>
									))}
								</ul>
							</>
						) : null}
						{outcome.skipped > 0 ? (
							<T id="ddns.keep-all.skipped" data={{ count: outcome.skipped }} />
						) : null}
					</div>
				) : (
					<div className="flex flex-col gap-4 text-sm">
						<div>
							<div className="mb-1 font-medium">
								<T id="ddns.keep-all.credentials" />
							</div>
							<ul className="flex flex-col gap-0.5">
								{keepAllCredentials(rows).map((entry) => (
									<li key={entry.credentialId} className="wrap-anywhere">
										<T
											id="ddns.keep-all.credential"
											data={{ name: entry.name, count: entry.count }}
										/>
									</li>
								))}
							</ul>
						</div>
						{versions.length > 1 ? (
							<ChoiceGroup
								name="keepAllIpVersion"
								legend={<T id="ddns.column.ip-version" />}
								options={versions.map((value) => ({ value, label: IP_VERSIONS[value] }))}
								value={chosen}
								onChange={setIpVersion}
								disabled={isPending}
								className="mb-0"
							/>
						) : credentials && providers ? (
							<p className="text-muted-foreground">
								<T id="ddns.keep-all.ipv4-only" />
							</p>
						) : null}
					</div>
				)}
			</AppModal.Body>
			<AppModal.Footer>
				{outcome ? (
					<Button type="button" onClick={remove}>
						<T id="action.close" />
					</Button>
				) : (
					<>
						<Button type="button" variant="ghost" onClick={remove} disabled={isPending}>
							<T id="cancel" />
						</Button>
						<Button type="button" isLoading={isPending} disabled={isPending} onClick={confirm}>
							<T id="ddns.keep-all.confirm" />
						</Button>
					</>
				)}
			</AppModal.Footer>
		</AppModal>
	);
});

export { showDdnsKeepAllModal };
