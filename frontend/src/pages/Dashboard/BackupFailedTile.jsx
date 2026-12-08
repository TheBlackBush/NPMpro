import { CalendarXIcon, ChevronRightIcon } from "lucide-react";
import { Link } from "react-router";
import { buttonVariants } from "src/components/ui/button";
import { Card } from "src/components/ui/card";
import { cn } from "src/lib/utils";
import { T } from "src/locale";
import { CARD_LINK, CARD_POP } from "src/modules/CardLink";

/**
 * The failed backup schedules: a tile across the whole row of the dashboard grid, so it never sits alone in a column.
 * The whole tile links to the backup settings; the button on the right is only its visible label (no nested control).
 *
 * @param {object} props
 * @param {{ id: number, name: string }[]} props.schedules   the enabled schedules whose last run failed (at least one)
 */
function BackupFailedTile({ schedules }) {
	const names = schedules.map((schedule) => schedule.name).join(", ");
	return (
		<Link to="/settings/backup" className={cn(CARD_LINK, "col-span-full")} data-backup-failed>
			<Card className={cn(CARD_POP, "border-destructive/40 bg-destructive/5 ring-destructive/30")}>
				<div className="flex min-w-0 flex-wrap items-center gap-3 px-(--card-spacing)">
					<span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-destructive/10 text-destructive">
						<CalendarXIcon className="size-5" aria-hidden="true" />
					</span>
					<div className="flex min-w-0 flex-1 flex-col">
						<span className="font-medium wrap-anywhere text-destructive">
							{schedules.length === 1 ? (
								<T id="dashboard.schedule-failed" data={{ name: schedules[0].name }} />
							) : (
								<T id="dashboard.schedules-failed" data={{ count: schedules.length }} />
							)}
						</span>
						<span className="line-clamp-2 text-muted-foreground text-sm wrap-anywhere">
							{schedules.length === 1 ? (
								<T id="dashboard.schedule-failed.hint" />
							) : (
								<T id="dashboard.schedules-failed.hint" data={{ names }} />
							)}
						</span>
					</div>
					<span
						className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}
						aria-hidden="true"
					>
						<T id="dashboard.open-backups" />
						<ChevronRightIcon />
					</span>
				</div>
			</Card>
		</Link>
	);
}

export { BackupFailedTile };
