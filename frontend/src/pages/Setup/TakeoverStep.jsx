import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "src/components/ui/card";
import { T } from "src/locale";
import { MigrationWizard } from "src/modals/Migration/MigrationWizard";

// a failed step keeps the general title: its error says the rest
const TITLES = {
	source: "migration.heading.source",
	preview: "migration.heading.preview",
	database: "migration.heading.database",
	running: "migration.heading.running",
	result: "migration.result.done",
};

function Page({ step, titleRef, children }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle ref={titleRef} tabIndex={-1} role="heading" aria-level={1} className="text-xl outline-none">
					<T id={TITLES[step] ?? "migration.title"} />
				</CardTitle>
				{step === "source" ? (
					<CardDescription>
						<T id="setup.account-ready" />
					</CardDescription>
				) : null}
			</CardHeader>
			{children}
		</Card>
	);
}

const PageFooter = ({ children }) => <CardFooter className="flex-wrap gap-2">{children}</CardFooter>;

const PAGE = { Frame: Page, Body: CardContent, Footer: PageFooter, page: true };

/** The second step of the setup: the takeover wizard as a card of the page */
export function TakeoverStep({ onClose }) {
	return <MigrationWizard frame={PAGE} onClose={onClose} />;
}
