import { keepFieldFocus } from "src/components/AppModal";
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
			<h1 className="sr-only">
				<T id="migration.title" />
			</h1>
			<CardHeader>
				<CardTitle ref={titleRef} tabIndex={-1} role="heading" aria-level={2} className="text-xl outline-none">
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

// data-window-body: an error alert inside takes the focus when it appears
const PageBody = ({ children }) => <CardContent data-window-body="">{children}</CardContent>;

const PageFooter = ({ children }) => (
	<CardFooter className="flex-wrap gap-2" onMouseDownCapture={keepFieldFocus}>
		{children}
	</CardFooter>
);

const PAGE = { Frame: Page, Body: PageBody, Footer: PageFooter, page: true };

/** The second step of the setup: the takeover wizard as a card of the page */
export function TakeoverStep({ onClose }) {
	return <MigrationWizard frame={PAGE} onClose={onClose} />;
}
