import { Component } from "react";
import { AppModal } from "src/components/AppModal";
import { Button } from "src/components/ui/button";
import { T } from "src/locale";
import { isChunkLoadError } from "src/modules/ChunkReload";

function ChunkError({ withTitle = true }) {
	return (
		<div role="alert" data-chunk-error className="flex flex-col items-center gap-3 p-6 text-center">
			{withTitle ? (
				<p className="m-0 font-semibold text-lg">
					<T id="error.chunk.title" />
				</p>
			) : null}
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
 * page; any other error is thrown again, or shows `fallback` when one is given. A changed `resetKey` clears a shown error (a navigation), without
 * remounting the children otherwise. `window` ({ visible, remove }) puts the message in a window of its own, for a
 * lazy window that has no frame to show it in.
 */
class ErrorBoundary extends Component {
	state = { error: null };

	static getDerivedStateFromError(error) {
		return { error };
	}

	// biome-ignore lint/style/useThisInClassMethods: React calls this lifecycle method on the instance
	componentDidCatch(error) {
		console.error(error);
	}

	componentDidUpdate(previous) {
		if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
	}

	render() {
		const { error } = this.state;
		if (!error) return this.props.children;
		// a bug of a page is not a load failure: it goes on to the next boundary and ends in main.jsx's onUncaughtError
		if (!isChunkLoadError(error)) {
			if (this.props.fallback !== undefined) return this.props.fallback;
			throw error;
		}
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
					<ChunkError withTitle={false} />
				</AppModal.Body>
			</AppModal>
		);
	}
}

export { ErrorBoundary };
