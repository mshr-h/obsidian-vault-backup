import { lstat, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { BackupInfo, BackupSettings } from "./types";
import { templateToRegex } from "./template";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A complete, newest-first list shared by the modal and retention policy. */
export async function listBackupFiles(
	backupFolderPath: string,
	template: string
): Promise<BackupInfo[]> {
	if (!backupFolderPath) return [];

	const pattern = templateToRegex(template);
	const files: BackupInfo[] = [];
	try {
		const entries = await readdir(backupFolderPath, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isFile() || !pattern.test(entry.name)) continue;

			const path = join(backupFolderPath, entry.name);
			const stats = await lstat(path);
			if (stats.isFile()) {
				files.push({ filename: entry.name, path, size: stats.size, created: stats.mtimeMs });
			}
		}
	} catch (error) {
		// Never prune from an incomplete listing, even if a file just disappeared.
		if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
			console.error("Error listing backup files:", error);
		}
		return [];
	}

	return files.sort((a, b) => b.created - a.created);
}

function shouldKeepBackup(
	index: number,
	created: number,
	settings: BackupSettings,
	now: number
): boolean {
	const { retentionMode, retentionKeepLastN: count, retentionKeepDays: days } = settings;
	const withinCount = count === 0 || index < count;
	const withinDays = days === 0 || created >= now - days * DAY_MS;

	switch (retentionMode) {
		case "keepLastN":
			return withinCount;
		case "keepDays":
			return withinDays;
		case "and":
			return withinCount && withinDays;
		case "or":
			if (count === 0) return withinDays;
			if (days === 0) return withinCount;
			return withinCount || withinDays;
		default:
			return true;
	}
}

export async function applyRetentionPolicy(
	backupFolderPath: string,
	settings: BackupSettings
): Promise<number> {
	const backups = await listBackupFiles(backupFolderPath, settings.filenameTemplate);
	const now = Date.now();
	let deletedCount = 0;
	for (const [index, backup] of backups.entries()) {
		if (shouldKeepBackup(index, backup.created, settings, now)) continue;
		try {
			await unlink(backup.path);
			deletedCount++;
		} catch (error) {
			console.error(`Failed to delete backup ${backup.filename}:`, error);
		}
	}
	return deletedCount;
}
