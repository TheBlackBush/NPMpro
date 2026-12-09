import { LoaderCircle } from "lucide-react";
import { Card, CardContent } from "src/components/ui/card";
import { T } from "src/locale";
import { AuthLayout } from "src/shell/AuthLayout";

// shown while the backend starts after an update or a restart; the health check goes on by itself
export function Starting() {
	return (
		<AuthLayout>
			<Card>
				<CardContent role="status" aria-live="polite" className="flex flex-col items-center gap-3 text-center">
					<div className="flex size-20 items-center justify-center rounded-full bg-muted">
						<LoaderCircle aria-hidden="true" className="size-10 animate-spin text-muted-foreground" />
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
