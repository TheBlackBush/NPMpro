import { lazy, Suspense } from "react";
import { ErrorBoundary } from "src/components/ErrorBoundary";
import EasyModal from "src/modules/easyModal";

// the window loads when the first one opens, so the Settings page stays small
const WebhookDeliveriesWindow = lazy(() => import("./WebhookDeliveriesWindow"));

/**
 * The deliveries of a webhook (the row of the list)
 */
const showWebhookDeliveriesModal = (webhook) => {
	EasyModal.show(WebhookDeliveriesModal, { webhook });
};

const WebhookDeliveriesModal = EasyModal.create(({ webhook, visible, remove }) => (
	<ErrorBoundary window={{ visible, remove }}>
		<Suspense fallback={null}>
			<WebhookDeliveriesWindow webhook={webhook} visible={visible} remove={remove} />
		</Suspense>
	</ErrorBoundary>
));

export { showWebhookDeliveriesModal };
