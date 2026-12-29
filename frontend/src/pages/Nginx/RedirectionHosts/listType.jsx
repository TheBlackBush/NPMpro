import { deleteRedirectionHost, toggleRedirectionHost } from "src/api/backend";
import { useRedirectionHosts } from "src/hooks";
import { showRedirectionHostModal } from "src/modals";
import { redirectionSummary } from "src/modules/Forward";
import { HOST_TYPES } from "src/modules/HostTypes";
import { SEARCH_TEXT } from "src/modules/ObjectSearch";
import Table, { useColumns } from "./Table";

export const redirectionHostList = {
	...HOST_TYPES.redirection,
	type: "redirection",
	pagingKey: "redirection-hosts",
	useList: useRedirectionHosts,
	useColumns,
	Table,
	toggle: toggleRedirectionHost,
	remove: deleteRedirectionHost,
	showModal: showRedirectionHostModal,
	searchText: SEARCH_TEXT.redirection,
	deleteSubject: (host) => host?.domainNames.join(", "),
	deleteDetails: (host) => host && redirectionSummary(host),
};
