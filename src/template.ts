import { moment } from "obsidian";

const DEFAULT_FORMATS = {
	date: "YYYY-MM-DD",
	time: "HHmmss",
	datetime: "YYYY-MM-DD_HHmmss",
};

const PLACEHOLDER = /\{\{(?:vault|(date|time|datetime)(?::([^}]+))?)\}\}/g;
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/g;

type TemplatePart = string | { format: string };

function templateParts(template: string, vaultName: string): TemplatePart[] {
	const parts: TemplatePart[] = [];
	const safeName = vaultName.replace(INVALID_FILENAME_CHARS, "_");
	let offset = 0;
	for (const match of template.matchAll(PLACEHOLDER)) {
		parts.push(template.slice(offset, match.index));
		const token = match[1] as keyof typeof DEFAULT_FORMATS | undefined;
		parts.push(token ? { format: match[2] ?? DEFAULT_FORMATS[token] } : safeName);
		offset = match.index + match[0].length;
	}
	parts.push(template.slice(offset));
	return parts;
}

function render(parts: TemplatePart[], time: ReturnType<typeof moment.utc>): string {
	return parts.map(part => typeof part === "string" ? part : time.format(part.format)).join("");
}

export function parseTemplate(template: string, vaultName: string): string {
	return render(templateParts(template, vaultName), moment.utc().local());
}

// Moment treats square brackets as delimiters. Escape those separately.
function quoteLiteral(text: string): string {
	return text.replace(/\[|\]|[^[\]]+/g, part =>
		part === "[" || part === "]" ? "\\" + part : "[" + part + "]"
	);
}

/** Only accept names the formatter can produce for this vault and template. */
export function createBackupMatcher(template: string, vaultName: string): (filename: string) => boolean {
	const parts = templateParts(template, vaultName);
	if (parts.every(part => typeof part === "string")) {
		const filename = parts.join("") + ".zip";
		return candidate => candidate === filename;
	}

	const format = parts.map(part => typeof part === "string" ? quoteLiteral(part) : part.format).join("");
	// Only parse offsets for timezone tokens. A quoted [Z] is ordinary text.
	const hasZone = parts.some(part =>
		typeof part !== "string" && part.format.replace(/\[[^\]]*\]|\\./g, "").includes("Z")
	);
	return filename => {
		if (!filename.endsWith(".zip")) return false;
		const stem = filename.slice(0, -4);
		const time = hasZone ? moment.parseZone(stem, format, true) : moment.utc(stem, format, true);
		// Strict parsing can still normalize 24:00 or accept non-canonical padding.
		return time.isValid() && render(parts, time) === stem;
	};
}
