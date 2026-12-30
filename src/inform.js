import * as util from "node:util";

export const PAT_TAG_FMT = /<(\w+)\|(.*?)>/g;

// Map of identifiers to valid first arguments to node:util.styleText().
export const FMT_MAP = {
	errTag: ["redBright", "bold"],
	warnTag: ["yellowBright", "bold"],
	infoTag: ["blueBright", "bold"],

	path: "greenBright",
	id: "blueBright",
};

export function tagFmt(txt) {
	return txt.replace(PAT_TAG_FMT, (_match, fmt, content) => util.styleText(FMT_MAP[fmt], content));
}

export function info(msg) {
	console.info(tagFmt(`<infoTag|Info:> ${msg}`));
}

export function warn(msg) {
	console.warn(tagFmt(`<warnTag|Warning:> ${msg}`));
}

// NOTE: used to process.exit(0).
export function err(msg) {
	console.error(tagFmt(`<errTag|Error:> ${msg}`));
}
