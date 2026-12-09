import { Card, CardContent } from "src/components/ui/card";
import { T } from "src/locale";
import { AuthLayout } from "src/shell/AuthLayout";

// shown while the backend starts after an update or a restart; the health check goes on by itself
export function Starting() {
	return (
		<AuthLayout>
			<Card>
				<CardContent role="status" aria-live="polite" className="flex flex-col items-center gap-3 text-center">
					{/* three dots that rise one after another (npmpro-dots in styles/globals.css); still with reduced motion */}
					<div aria-hidden="true" className="npmpro-dots flex h-20 items-center justify-center gap-2">
						<span className="size-3 rounded-full bg-primary" />
						<span className="size-3 rounded-full bg-primary" />
						<span className="size-3 rounded-full bg-primary" />
					</div>
					<h1 className="m-0 font-semibold text-xl">
						<T id="starting.title" />
					</h1>
					<p className="m-0 text-muted-foreground text-sm">
						<T id="starting.content" />
					</p>
				</CardContent>
			</Card>
		</AuthLayout>
	);
}
