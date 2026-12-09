import { ChevronDown, Lightbulb } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { Button, HasPermission } from "src/components";
import { Input } from "src/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "src/components/ui/popover";
import { useDdnsSuggestions } from "src/hooks";
import { T } from "src/locale";
import { showDdnsKeepAllModal, showDdnsRecordModal } from "src/modals";
import { filterSuggestions, recordPrefill, SEARCH_FROM } from "src/modules/DdnsSuggestions";
import { FOCUS_TARGET_ATTR, restoreRowFocus } from "src/modules/FocusReturn";
import { CERTIFICATES, MANAGE } from "src/modules/Permissions";

// the key of the tab's Add record button (data-focus-target), where focus goes once the banner is gone
export const ADD_RECORD_FOCUS = "ddns-add-record";

// the window opens once the popover has closed and returned focus, as the row action menus do: the record window for one
// suggestion, the Keep all updated window for a list of them
const openLater = (chosen) =>
	setTimeout(() => {
		if (Array.isArray(chosen)) showDdnsKeepAllModal(chosen);
		else showDdnsRecordModal(undefined, recordPrefill(chosen));
	}, 0);

/** Host names that could be kept updated: a grey banner with a Review button that lists them in a popover */
export function SuggestionsBar() {
	const { data } = useDdnsSuggestions();
	const intl = useIntl();
	const pending = useRef(null);
	const shown = useRef(false);
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const count = data?.length ?? 0;
	// the last suggestion saved: the banner and its button go, so focus moves to the tab's Add record button
	useEffect(() => {
		if (count > 0) shown.current = true;
		else if (shown.current) {
			shown.current = false;
			restoreRowFocus(ADD_RECORD_FOCUS, FOCUS_TARGET_ATTR);
		}
	}, [count]);
	if (count === 0) return null;
	const rows = filterSuggestions(data, query);
	return (
		<HasPermission section={CERTIFICATES} permission={MANAGE} hideError>
			<div
				className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-2.5 py-2 text-sm"
				data-ddns-suggestions={count}
			>
				<div className="flex min-w-0 items-start gap-2">
					<Lightbulb className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
					<span className="wrap-break-word">
						<T id="ddns.suggestions.count" data={{ count }} />
					</span>
				</div>
				<Popover
					open={open}
					onOpenChange={(next) => {
						setOpen(next);
						if (!next) setQuery("");
					}}
				>
					<PopoverTrigger asChild>
						<Button type="button" size="sm" data-focus-return={ADD_RECORD_FOCUS}>
							<T id="ddns.suggestions.review" />
							<ChevronDown data-icon="inline-end" aria-hidden="true" />
						</Button>
					</PopoverTrigger>
					<PopoverContent
						align="end"
						collisionPadding={8}
						className="max-h-[min(24rem,var(--radix-popover-content-available-height))] w-[calc(100vw-2rem)] overflow-hidden sm:w-96"
						onCloseAutoFocus={() => {
							const chosen = pending.current;
							pending.current = null;
							if (chosen) openLater(chosen);
						}}
					>
						<div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto">
							<PopoverTitle>
								<T id="ddns.suggestions.title" />
							</PopoverTitle>
							{count >= SEARCH_FROM ? (
								<Input
									type="search"
									value={query}
									onChange={(event) => setQuery(event.target.value)}
									placeholder={intl.formatMessage({ id: "ddns.suggestions.search" })}
									aria-label={intl.formatMessage({ id: "ddns.suggestions.search" })}
								/>
							) : null}
							{rows.length === 0 ? (
								<p className="text-muted-foreground">
									<T id="ddns.suggestions.none" />
								</p>
							) : (
								<ul className="flex flex-col gap-2">
									{rows.map((entry) => (
										<li key={entry.name} className="flex items-center justify-between gap-3">
											<span className="flex min-w-0 flex-col">
												<span className="wrap-anywhere">{entry.name}</span>
												<span className="text-xs text-muted-foreground">
													{entry.credentialName}
												</span>
											</span>
											<Button
												type="button"
												size="sm"
												onClick={() => {
													pending.current = entry;
													setOpen(false);
													setQuery("");
												}}
											>
												<T id="ddns.suggestions.keep-updated" />
												<span className="sr-only"> {entry.name}</span>
											</Button>
										</li>
									))}
								</ul>
							)}
						</div>
						{rows.length > 0 ? (
							<Button
								type="button"
								outline
								size="sm"
								className="w-full shrink-0"
								data-ddns-keep-all-open=""
								onClick={() => {
									pending.current = rows;
									setOpen(false);
									setQuery("");
								}}
							>
								<T id="ddns.suggestions.keep-all" data={{ count: rows.length }} />
							</Button>
						) : null}
					</PopoverContent>
				</Popover>
			</div>
		</HasPermission>
	);
}
