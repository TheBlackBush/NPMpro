import { PackageOpen } from "lucide-react";
import { Button, ErrorAlert } from "src/components";
import { useMigrationStatus } from "src/hooks";
import { intl, T } from "src/locale";
import { openMigration, PROJECTS, reasonText } from "src/modules/Migration";
import { showError } from "src/notifications";
import { SettingsCard } from "../SettingsCard";

const label = (id) => intl.formatMessage({ id });

const start = () => openMigration().catch(() => showError(label("error.chunk.text")));

/** The takeover of an older installation, or why this instance cannot do it */
function MigrationCard() {
	const { data, error } = useMigrationStatus();
	return (
		<SettingsCard
			id="migration"
			title={<T id="migration.card" data={{ npm: PROJECTS.npm.name, plus: PROJECTS.plus.name }} />}
			info={<T id="migration.card.info" />}
			actions={
				data?.available ? (
					<Button onClick={start}>
						<PackageOpen aria-hidden="true" />
						<T id="migration.card.start" />
					</Button>
				) : null
			}
		>
			{error ? <ErrorAlert error={error} /> : null}
			{data?.available ? <T id="migration.card.ready" /> : null}
			{data && !data.available ? (
				<div data-testid="migration-not-available">
					<T id="migration.not-available" data={{ reasons: reasonText(data.reasons, label) }} />
				</div>
			) : null}
		</SettingsCard>
	);
}

export { MigrationCard };
