import * as api from "./base";

export async function getCrowdsecBotDetection() {
	return await api.get({ url: "/settings/crowdsec/bot-detection" });
}
