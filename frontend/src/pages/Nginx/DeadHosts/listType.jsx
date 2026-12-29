import { deleteDeadHost, toggleDeadHost } from "src/api/backend";
import { useDeadHosts } from "src/hooks";
import { showDeadHostModal } from "src/modals";
import { HOST_TYPES } from "src/modules/HostTypes";
import { SEARCH_TEXT } from "src/modules/ObjectSearch";
import Table, { useColumns } from "./Table";

export const deadHostList = {
	...HOST_TYPES.dead,
	type: "dead",
	pagingKey: "dead-hosts",
	useList: useDeadHosts,
	useColumns,
	Table,
	toggle: toggleDeadHost,
	remove: deleteDeadHost,
	showModal: showDeadHostModal,
	searchText: SEARCH_TEXT.dead,
	deleteSubject: (host) => host?.domainNames.join(", "),
};
