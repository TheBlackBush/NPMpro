import { useQueries } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
	getAccessLists,
	getCertificates,
	getDeadHosts,
	getProxyHosts,
	getRedirectionHosts,
	getStreams,
} from "src/api/backend";
import { StatusBadge } from "src/components/StatusBadge";
import { CommandEmpty, CommandGroup, CommandItem, CommandList, CommandShortcut } from "src/components/ui/command";
import { useUser } from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import {
	showAccessListModal,
	showDeadHostModal,
	showProxyHostModal,
	showRedirectionHostModal,
	showStreamModal,
} from "src/modals";
import { findObjects, listLink, searchTypesOf, shownListCount } from "src/modules/ObjectSearch";
import { sectionAccent } from "src/modules/SectionAccents";
import { sectionIcon } from "./useNavItems";

const FETCH = {
	proxy: getProxyHosts,
	redirection: getRedirectionHosts,
	dead: getDeadHosts,
	stream: getStreams,
	certificate: getCertificates,
	"access-list": getAccessLists,
};
// a type without an entry (certificates have no view-only window) opens its list page, filtered to the name
const SHOW = {
	proxy: showProxyHostModal,
	redirection: showRedirectionHostModal,
	dead: showDeadHostModal,
	stream: showStreamModal,
	"access-list": showAccessListModal,
};
// a screen reader hears the count once the typing pauses, not after every letter
const ANNOUNCE_MS = 500;

/**
 * The lists of the types, with the query keys of their list pages (one cache), read only once something is typed. Not
 * the list hooks: those also read again every 3 seconds while a DNS record is pending.
 */
const useLists = (types, enabled) =>
	useQueries({
		queries: types.map(({ id, listKey, expand }) => ({
			queryKey: [listKey, { expand }],
			queryFn: () => FETCH[id](expand),
			staleTime: 60 * 1000,
			enabled,
		})),
	});

function useAnnouncement(text) {
	const [announced, setAnnounced] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setAnnounced(text), text === "" ? 0 : ANNOUNCE_MS);
		return () => clearTimeout(timer);
	}, [text]);
	return announced;
}

function ResultItem({ type, item, onPick }) {
	const Icon = sectionIcon(type.section);
	return (
		<CommandItem value={`${type.id}:${item.id}`} onSelect={() => onPick(type, item)}>
			<Icon className={cn("shrink-0", sectionAccent(type.section).text)} aria-hidden="true" />
			<span className="min-w-0 truncate">{item.name}</span>
			{item.more > 0 ? <span className="shrink-0 text-muted-foreground text-xs">+{item.more}</span> : null}
			{item.disabled ? (
				<StatusBadge tone="muted" dot={false} className="shrink-0">
					<T id="disabled" />
				</StatusBadge>
			) : null}
			{item.detail === "" ? null : (
				<CommandShortcut className="min-w-0 max-w-1/2 truncate tracking-normal">{item.detail}</CommandShortcut>
			)}
		</CommandItem>
	);
}

/**
 * The list of the open palette with the hosts, streams, certificates and access lists that match, below the pages
 * (children). A chunk of its own (CommandPalette.jsx loads it when the palette opens).
 *
 * @param {Object}   props
 * @param {string}   props.query
 * @param {number}   props.pageCount    how many pages and sections match
 * @param {Function} props.onOpenWindow (show) => closes the palette, then runs show
 * @param {Function} props.onGoTo       (to) => closes the palette, then goes there (a page with unsaved changes asks)
 * @param {import("react").ReactNode} props.children  the page groups
 */
export default function PaletteResults({ query, pageCount, onOpenWindow, onGoTo, children }) {
	const { data: user } = useUser("me");
	const typed = query.trim() !== "";
	const types = searchTypesOf(user);
	const lists = useLists(types, typed);

	const groups = types.map((type, index) => {
		const { data, isError } = lists[index];
		return {
			type,
			label: intl.formatMessage({ id: type.labelKey }),
			// a failed refetch keeps the rows read before
			failed: !data && isError,
			loading: !(data || isError),
			...findObjects(type, data ?? [], query),
		};
	});
	const loading = typed && (!user || groups.some((group) => group.loading));
	const failed = typed ? groups.filter((group) => group.failed) : [];
	const count = groups.reduce((sum, group) => sum + group.total, pageCount);
	const loadFailed = intl.formatMessage({ id: "palette.load-failed" });
	const announced = useAnnouncement(
		!typed || loading
			? ""
			: [
					intl.formatMessage({ id: "palette.count" }, { count }),
					...failed.map((group) => `${group.label}: ${loadFailed}`),
				].join(". "),
	);

	const pick = (type, item) => {
		const show = SHOW[type.id];
		if (show) onOpenWindow(() => show(item.id));
		else onGoTo(listLink(type, item.name));
	};

	return (
		<>
			{/* data-results: the browser flow waits for this part, not for the line shown while the chunk loads */}
			<p role="status" className="sr-only" data-results="">
				{announced}
			</p>
			<CommandList label={intl.formatMessage({ id: "palette.title" })}>
				{children}
				{groups
					// read in render: the query results are tracked, a change of failureCount renders only when it was read
					.slice(0, shownListCount(lists))
					.filter((group) => group.total > 0 || (typed && group.failed))
					.map(({ type, label, total, items, failed: noData }) => (
						<CommandGroup key={type.id} heading={label}>
							{noData ? (
								<div className="px-2 py-1.5 text-muted-foreground text-sm">{loadFailed}</div>
							) : null}
							{items.map((item) => (
								<ResultItem key={item.id} type={type} item={item} onPick={pick} />
							))}
							{total > items.length ? (
								<CommandItem value={`${type.id}:all`} onSelect={() => onGoTo(listLink(type, query))}>
									<span className="text-muted-foreground">
										<T id="palette.show-all" data={{ count: total }} />
									</span>
								</CommandItem>
							) : null}
						</CommandGroup>
					))}
				{loading ? (
					<div className="px-3 py-2 text-muted-foreground text-sm">
						<T id="loading" />
					</div>
				) : null}
				{loading || failed.length > 0 ? null : (
					<CommandEmpty>
						<T id="palette.empty" />
					</CommandEmpty>
				)}
			</CommandList>
		</>
	);
}
