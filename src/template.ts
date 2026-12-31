import { moment } from "obsidian";

const DEFAULT_FORMATS = {
	date: "YYYY-MM-DD",
	time: "HHmmss",
	datetime: "YYYY-MM-DD_HHmmss",
};

const PLACEHOLDER = /\{\{(?:vault|(date|time|datetime)(?::([^}]+))?)\}\}/g;
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/g;

export function parseTemplate(template: string, vaultName: string): string {
	const now = moment.utc().local();
	const safeName = vaultName.replace(INVALID_FILENAME_CHARS, "_");
	// Substitute once so the vault name cannot introduce new placeholders.
	return template.replace(PLACEHOLDER, (
		_match: string,
		token: keyof typeof DEFAULT_FORMATS | undefined,
		format?: string
	) => token ? now.format(format ?? DEFAULT_FORMATS[token]) : safeName);
}

function escapeRegex(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match the same placeholders as the formatter, escaping literal text only. */
export function templateToRegex(template: string): RegExp {
	let pattern = "^";
	let offset = 0;
	for (const match of template.matchAll(PLACEHOLDER)) {
		pattern += escapeRegex(template.slice(offset, match.index));
		pattern += match[1] ? ".+?" : '[^<>:"/\\\\|?*]+';
		offset = match.index + match[0].length;
	}
	return new RegExp(pattern + escapeRegex(template.slice(offset)) + "\\.zip$");
}
