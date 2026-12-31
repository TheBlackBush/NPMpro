import { PackageOpen } from "lucide-react";
import { AppModal } from "src/components";
import { T } from "src/locale";
import EasyModal from "src/modules/easyModal";
import { MigrationWizard } from "./Migration/MigrationWizard";

function Window({ show, number, running, titleRef, onClose, children }) {
	return (
		<AppModal show={show} onHide={onClose} size="xl" backdrop="static" keyboard={!running}>
			<AppModal.Header closeButton={!running}>
				<AppModal.Title ref={titleRef} tabIndex={-1} className="flex items-center gap-2 outline-none">
					<PackageOpen className="size-5 shrink-0" aria-hidden="true" />
					<T id="migration.title" />
					{number ? (
						<span className="text-sm font-normal whitespace-nowrap text-muted-foreground">
							<T id="migration.step" data={number} />
						</span>
					) : null}
				</AppModal.Title>
			</AppModal.Header>
			{children}
		</AppModal>
	);
}

const WINDOW = { Frame: Window, Body: AppModal.Body, Footer: AppModal.Footer, page: false };

/** The takeover wizard in a window, from Settings */
const MigrationModal = EasyModal.create(({ visible, remove }) => (
	<MigrationWizard frame={WINDOW} show={visible} onClose={remove} />
));

const showMigrationModal = () => {
	EasyModal.show(MigrationModal);
};

export { showMigrationModal };
