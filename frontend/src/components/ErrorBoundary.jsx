import { Component } from "react";
import { AppModal } from "src/components/AppModal";
import { Button } from "src/components/ui/button";
import { T } from "src/locale";

function ChunkError() {
	return (
		<div role="alert" data-chunk-error className="flex flex-col items-center gap-3 p-6 text-center">
			<p className="m-0 font-semibold text-lg">
				<T id="error.chunk.title" />
			</p>
			<p className="m-0 max-w-md text-muted-foreground text-sm">
				<T id="error.chunk.text" />
			</p>
			<Button type="button" onClick={() => location.reload()}>
				<T id="error.chunk.reload" />
			</Button>
		</div>
	);
}

/**
 * Catches a part that fails to load (a lazy chunk the server no longer has) and offers Reload instead of a blank
 * page. `window` ({ visible, remove }) puts the message in a window of its own, for a lazy window that has no frame
 * to show it in.
 */
class ErrorBoundary extends Component {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	// biome-ignore lint/style/useThisInClassMethods: React calls this lifecycle method on the instance
	componentDidCatch(error) {
		console.error(error);
	}

	render() {
		if (!this.state.failed) return this.props.children;
		const { window: frame } = this.props;
		if (!frame) return <ChunkError />;
		return (
			<AppModal show={frame.visible} onHide={frame.remove}>
				<AppModal.Header closeButton>
					<AppModal.Title>
						<T id="error.chunk.title" />
					</AppModal.Title>
				</AppModal.Header>
				<AppModal.Body>
					<ChunkError />
				</AppModal.Body>
			</AppModal>
		);
	}
}

export { ErrorBoundary };
