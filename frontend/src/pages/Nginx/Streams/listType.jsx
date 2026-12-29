import { deleteStream, toggleStream } from "src/api/backend";
import { useStreams } from "src/hooks";
import { showStreamModal } from "src/modals";
import { streamTarget } from "src/modules/Forward";
import { HOST_TYPES } from "src/modules/HostTypes";
import { SEARCH_TEXT } from "src/modules/ObjectSearch";
import Table, { useColumns } from "./Table";

export const streamList = {
	...HOST_TYPES.stream,
	type: "stream",
	pagingKey: "streams",
	useList: useStreams,
	useColumns,
	Table,
	toggle: toggleStream,
	remove: deleteStream,
	showModal: showStreamModal,
	searchText: SEARCH_TEXT.stream,
	deleteSubject: (stream) => (stream ? `${stream.incomingPort} → ${streamTarget(stream)}` : null),
	deleteDetails: (stream) => stream?.npmproDescription,
};
