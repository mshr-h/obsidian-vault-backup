import { Notice } from "obsidian";
import * as path from "node:path";
import type { BackupSettings } from "./types";
import { getBackupFolderPath, getCurrentOsLabel } from "./platform";
import { parseTemplate } from "./template";
import { createZipBackup } from "./zip";
import { applyRetentionPolicy } from "./retention";
import { cloneSettings } from "./settings";

export class BackupManager {
	private isRunning = false;

	/** Returns the published ZIP path, or null when skipped or unsuccessful. */
	async executeBackup(
		vaultPath: string,
		vaultName: string,
		profile: BackupSettings
	): Promise<string | null> {
		if (this.isRunning) {
			new Notice("Backup is already in progress");
			return null;
		}

		// Keep the archive and its retention policy on the same profile snapshot.
		const settings = cloneSettings(profile);
		const backupFolderPath = getBackupFolderPath(settings);
		if (!backupFolderPath) {
			new Notice(`Backup folder path for ${getCurrentOsLabel()} is not configured`);
			return null;
		}

		this.isRunning = true;

		try {
			new Notice("Starting backup...");

			const filename = parseTemplate(settings.filenameTemplate, vaultName);
			const backupPath = await createZipBackup(
				vaultPath,
				path.join(backupFolderPath, filename),
				settings.compressionLevel,
				settings.excludedPaths
			);

			new Notice(`Backup completed: ${path.basename(backupPath)}`);

			await applyRetentionPolicy(backupFolderPath, settings, vaultName);
			return backupPath;
		} catch (error) {
			console.error("Backup failed:", error);
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Backup failed: ${message}`);
			return null;
		} finally {
			this.isRunning = false;
		}
	}

	isBackupRunning(): boolean {
		return this.isRunning;
	}
}
