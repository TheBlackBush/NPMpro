// Every key of every language must use the same ICU argument names as ui/en.json: a text without {status} shows a
// bare answer, a text with a name the code never passes shows the raw {name}. Run from any folder:
// node translations/check-placeholders.js
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { argumentMismatches } from "../src/modules/IcuArguments.js";

const UI = join(new URL(".", import.meta.url).pathname, "ui");
const read = (file) => JSON.parse(readFileSync(join(UI, file), "utf8"));
const english = read("en.json");

let failed = false;
for (const file of readdirSync(UI).filter((name) => name.endsWith(".json") && name !== "en.json")) {
	for (const { key, expected, found } of argumentMismatches(english, read(file))) {
		failed = true;
		console.log(`ui/${file}: ${key}: expected {${expected.join(", ")}}, found {${found.join(", ")}}`);
	}
}
process.exit(failed ? 1 : 0);
