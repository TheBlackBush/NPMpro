// The value column of the Environment page: a secret shows only whether it is set, a variable without a value shows
// "empty", every other one its value. An item used on the first start only carries a note next to it.
export function environmentCell(item) {
	const firstStartOnly = item.firstStartOnly === true;
	if (item.secret) {
		return {
			kind: "secret",
			textId: item.set ? "settings.environment.secret.set" : "settings.environment.secret.unset",
			firstStartOnly,
		};
	}
	if (typeof item.value !== "string" || item.value === "") {
		return { kind: "empty", textId: "settings.environment.empty", firstStartOnly };
	}
	return { kind: "value", value: item.value, firstStartOnly };
}
