import { PackageOpen } from "lucide-react";
import { Button } from "src/components";
import { useMigrationStatus } from "src/hooks";
import { intl, T } from "src/locale";
import { openMigration, PROJECTS } from "src/modules/Migration";
import { showError } from "src/notifications";
import { SettingsCard } from "../SettingsCard";

const start = () => openMigration().catch(() => showError(intl.formatMessage({ id: "error.chunk.text" })));

/** The takeover of an older installation; nothing while this instance cannot do one */
function MigrationCard() {
	const { data } = useMigrationStatus();
	if (!data?.available) return null;
	return (
		<SettingsCard
			id="migration"
			title={<T id="migration.card" data={{ npm: PROJECTS.npm.name, plus: PROJECTS.plus.name }} />}
			info={<T id="migration.card.info" />}
			actions={
				<Button onClick={start}>
					<PackageOpen aria-hidden="true" />
					<T id="migration.card.start" />
				</Button>
			}
		>
			<T id="migration.card.ready" />
		</SettingsCard>
	);
}

export { MigrationCard };
