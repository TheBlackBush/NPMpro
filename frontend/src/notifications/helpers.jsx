import { toast } from "sonner";
import { ApiErrorContent } from "src/components/ErrorAlert";
import { intl } from "src/locale";

const showSuccess = (message) => {
	toast.success(intl.formatMessage({ id: "notification.success" }), { description: message });
};

const showError = (message) => {
	toast.error(intl.formatMessage({ id: "notification.error" }), { description: message, duration: 10_000 });
};

const showWarning = (message) => {
	toast.warning(intl.formatMessage({ id: "notification.warning" }), { description: message, duration: 10_000 });
};

const showApiError = (err) => {
	showError(<ApiErrorContent error={err} />);
};

const showObjectSuccess = (obj, action) => {
	showSuccess(
		intl.formatMessage(
			{
				id: `notification.object-${action}`,
			},
			{ object: intl.formatMessage({ id: obj }) },
		),
	);
};

/**
 * The backend saves a host even when nginx rejects its config, it then marks the host offline.
 * Returns the nginx error (possibly empty) for an enabled host marked offline, or null if the config is fine or the
 * host is disabled.
 */
const getNginxConfigError = (row) =>
	row?.enabled && row.npmproNginxOnline === false ? row.npmproNginxErr || "" : null;

// saved: lead with "was saved, but nginx rejected its config" (a save); false shows the nginx text alone (a retry
// saves nothing)
const NginxConfigErrorMsg = ({ obj, nginxErr, saved = true }) => (
	<>
		{saved &&
			intl.formatMessage({ id: "notification.object-nginx-error" }, { object: intl.formatMessage({ id: obj }) })}
		{nginxErr && (
			<pre
				className={
					saved ? "mt-2 whitespace-pre-wrap font-mono text-xs" : "whitespace-pre-wrap font-mono text-xs"
				}
			>
				{nginxErr}
			</pre>
		)}
	</>
);

/**
 * @param {string} obj       the host type's object key (proxy-host, ...)
 * @param {string} nginxErr  the nginx text
 * @param {{ title?: string, saved?: boolean }} [options]  title: the toast heading when it is not the default (a retry
 *   says "Still failing"); saved: false for a retry, which saved nothing
 */
const showNginxConfigError = (
	obj,
	nginxErr,
	{ title = intl.formatMessage({ id: "notification.nginx-config-error" }), saved = true } = {},
) => {
	toast.error(title, {
		description: <NginxConfigErrorMsg obj={obj} nginxErr={nginxErr} saved={saved} />,
		duration: Number.POSITIVE_INFINITY,
	});
};

export {
	getNginxConfigError,
	NginxConfigErrorMsg,
	showApiError,
	showError,
	showNginxConfigError,
	showObjectSuccess,
	showSuccess,
	showWarning,
};
