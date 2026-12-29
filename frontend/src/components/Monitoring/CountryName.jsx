import { GlobeIcon, HouseIcon, NetworkIcon } from "lucide-react";
import { Flag } from "src/components";
import { TapTooltip } from "src/components/TapTooltip";
import { currentLocale, intl } from "src/locale";
import { isLocalNetwork, isTailscaleNetwork } from "src/modules/LocalNetwork";
import { countryName, isCountryCode } from "src/modules/Monitoring";

/**
 * Country name in the app locale: "Local network" for "~L", "Tailscale / CGNAT" for "~T", "Unknown" for "--", null or
 * anything that is not a two-letter code.
 */
const countryLabel = (code) => {
	if (isLocalNetwork(code)) return intl.formatMessage({ id: "traffic.local-network" });
	if (isTailscaleNetwork(code)) return intl.formatMessage({ id: "traffic.tailscale-network" });
	return isCountryCode(code) ? countryName(code, currentLocale) : intl.formatMessage({ id: "unknown" });
};

/**
 * Flag and country name; a house icon for the local network, a network icon for Tailscale, a world icon and "Unknown"
 * when the code is not a country.
 *
 * @param {object} props
 * @param {string|null} props.code two-letter country code
 */
function CountryName({ code }) {
	// one tooltip for flag and name (hover and focus): the full name, which the cut label may not show
	return (
		<TapTooltip content={countryLabel(code)} tap={false}>
			<span className="inline-flex max-w-full items-center gap-2">
				{isCountryCode(code) ? (
					<Flag countryCode={code.toUpperCase()} className="shrink-0" tooltip={false} />
				) : isLocalNetwork(code) ? (
					<HouseIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
				) : isTailscaleNetwork(code) ? (
					<NetworkIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
				) : (
					<GlobeIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
				)}
				<span className="truncate">{countryLabel(code)}</span>
			</span>
		</TapTooltip>
	);
}

export { CountryName, countryLabel };
