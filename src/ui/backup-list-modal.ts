import { Modal, App } from "obsidian";
import { listBackupFiles } from "../retention";

export class BackupListModal extends Modal {
	constructor(
		app: App,
		private readonly backupFolderPath: string,
		private readonly template: string
	) {
		super(app);
	}

	async onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl("h2", { text: "Backup files" });

		const backups = await listBackupFiles(this.backupFolderPath, this.template, this.app.vault.getName());

		if (backups.length === 0) {
			contentEl.createEl("p", { text: "No backup files found." });
			return;
		}

		const table = contentEl.createEl("table", {
			cls: "backup-list-table",
		});

		const header = table.createEl("thead").createEl("tr");
		for (const text of ["Filename", "Size", "Created"]) {
			header.createEl("th", { text });
		}

		const tbody = table.createEl("tbody");
		for (const backup of backups) {
			const row = tbody.createEl("tr");
			row.createEl("td", { text: backup.filename });
			const sizeInMB = (backup.size / (1024 * 1024)).toFixed(2);
			row.createEl("td", { text: `${sizeInMB} MB` });
			row.createEl("td", { text: new Date(backup.created).toLocaleString() });
		}
	}
}
