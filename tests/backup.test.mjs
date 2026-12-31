import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { moment } from "obsidian";
import { BackupManager } from "../src/backup.ts";
import { applyRetentionPolicy, listBackupFiles } from "../src/retention.ts";
import { createBackupMatcher, parseTemplate } from "../src/template.ts";
import { DEFAULT_SETTINGS } from "../src/settings.ts";
import { readZip } from "./support/zip.mjs";

test("filename formatting keeps local time and matches the retention pattern", (t) => {
	t.mock.method(moment, "now", () => new Date(2026, 9, 17, 13, 45, 12).getTime());
	for (const [template, expected] of [
		["{{vault}}_{{datetime}}", "My_Vault_2026-10-17_134512"],
		["{{date:YYYY.MM.DD}}_{{time:HH-mm}}", "2026.10.17_13-45"],
		["{{date}}_{{time}}", "2026-10-17_134512"],
		["backup[1]_{{datetime:YYYY-MM-DD}}", "backup[1]_2026-10-17"],
		["{{date:YYYYMMDD}}{{time:HHmmss}}-{{vault}}", "20261017134512-My_Vault"],
		["{{vault}}_{{datetime:YYYY-MM-DD[archive]HHmmss}}", "My_Vault_2026-10-17archive134512"],
		["{{vault}}.{{datetime:YYYY-MM-DD[T]HH-mm-ss[Z]}}", "My_Vault.2026-10-17T13-45-12Z"],
	]) {
		assert.equal(parseTemplate(template, "My/Vault"), expected);
		const matches = createBackupMatcher(template, "My/Vault");
		assert.equal(matches(`${expected}.zip`), true);
		assert.equal(matches(`${expected}.tmp.123`), false);
	}
});

test("vault names and template punctuation stay literal", () => {
	const template = "notes[1].+({{vault}})_{{unknown}}";
	const expected = "notes[1].+($&-{{date}})_{{unknown}}";
	assert.equal(parseTemplate(template, "$&-{{date}}"), expected);
	const matches = createBackupMatcher(template, "$&-{{date}}");
	assert.equal(matches(`${expected}.zip`), true);
	assert.equal(matches("notes1X(foo)_{{unknown}}.zip"), false);
	assert.equal(matches("notes[1].+(foo)_other.zip"), false);
	assert.equal(matches("notes[1].+(foo)_{{unknown}}.zip"), false);
});

test("dates must round-trip through the exact template for this vault", () => {
	const zoned = createBackupMatcher("{{vault}}_{{datetime:YYYY-MM-DD_HHmmssZZ}}", "Work");
	assert.ok(zoned("Work_2026-10-17_134512+0900.zip"));
	assert.ok(zoned("Work_2026-10-17_134512-0700.zip"));
	const matches = createBackupMatcher("{{date:YYYY.MM.DD}}_[{{vault}}]_{{time:HH-mm}}", "A+B[1]/$&");
	assert.ok(matches("2024.02.29_[A+B[1]_$&]_23-59.zip"));
	for (const name of [
		"2023.02.29_[A+B[1]_$&]_23-59.zip",
		"2024.02.29_[A+B[1]_$&]_24-00.zip",
		"2024.02.29_[A+B[1]_$&]_1-02.zip",
		"2024.02.29_[A+B[1]_$&]_23-59.zip.bak",
		"2024.02.29_[A+B[1]_$&]_23-59.zip\n",
		"2024.02.29_[Other]_23-59.zip",
	]) assert.equal(matches(name), false, name);
});

test("default retention and listing ignore other vaults and unrelated ZIP files", async (t) => {
	const directory = await fs.mkdtemp(join(tmpdir(), "vault-backup-shared-"));
	t.after(() => fs.rm(directory, { recursive: true, force: true }));
	const current = Array.from({ length: 10 }, (_, i) => `Work_2026-12-${10 + i}_120000.zip`);
	const expired = "Work_2025-01-01_120000.zip";
	const unrelated = [
		"Home_2026-01-01_120000.zip",
		"Work_Archive_2026-01-01_120000.zip",
		"invoice_2025.zip",
		"Work_invoice.zip",
		"Work_2026-02-30_120000.zip",
		"Work_2026-12-31_116000.zip",
		"Work_2026-12-31_120000_copy.zip",
	];
	for (const name of [expired, ...unrelated]) {
		const file = join(directory, name);
		await fs.writeFile(file, name);
		await fs.utimes(file, 1, 1);
	}
	for (const name of current) await fs.writeFile(join(directory, name), "recent");
	const files = await listBackupFiles(directory, DEFAULT_SETTINGS.filenameTemplate, "Work");
	assert.deepEqual(files.map(file => file.filename).sort(), [expired, ...current]);
	assert.equal(await applyRetentionPolicy(directory, DEFAULT_SETTINGS, "Work"), 1);
	assert.deepEqual((await fs.readdir(directory)).sort(), [...current, ...unrelated].sort());
	for (const name of unrelated) assert.equal(await fs.readFile(join(directory, name), "utf8"), name);
});

test("backup manager prevents concurrent backups and releases its lock after failure", async (t) => {
	const root = await fs.mkdtemp(join(tmpdir(), "vault-backup-manager-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const vault = join(root, "vault");
	const destination = join(root, "backups");
	await fs.mkdir(vault);
	await fs.writeFile(join(vault, "note.md"), "content");
	const settings = { ...DEFAULT_SETTINGS, backupFolderPathUnix: destination, backupFolderPathWindows: destination };
	const manager = new BackupManager();
	const pending = manager.executeBackup(vault, "vault", settings);
	assert.equal(manager.isBackupRunning(), true);
	assert.equal(await manager.executeBackup(vault, "vault", settings), null);
	const output = await pending;
	assert.equal(manager.isBackupRunning(), false);
	assert.equal((await readZip(output)).get("note.md").toString(), "content");
	t.mock.method(console, "error", () => {});
	assert.equal(await manager.executeBackup(join(root, "missing"), "vault", settings), null);
	assert.equal(manager.isBackupRunning(), false);
	assert.notEqual(await manager.executeBackup(vault, "vault", settings), null);
});

test("profile edits during a backup cannot change which archives get pruned", async (t) => {
	const root = await fs.mkdtemp(join(tmpdir(), "vault-backup-profile-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const vault = join(root, "vault");
	const destination = join(root, "backups");
	await fs.mkdir(vault);
	await fs.mkdir(destination);
	await fs.writeFile(join(vault, "note.md"), "content");
	const oldBackup = join(destination, "new_2020-01-01_000000.zip");
	await fs.writeFile(oldBackup, "old");
	await fs.utimes(oldBackup, 1, 1);
	const otherVault = join(destination, "other_2020-01-01_000000.zip");
	await fs.writeFile(otherVault, "unrelated");
	await fs.utimes(otherVault, 1, 1);
	const settings = {
		...DEFAULT_SETTINGS,
		backupFolderPathUnix: destination,
		backupFolderPathWindows: destination,
		retentionMode: "keepLastN",
		retentionKeepLastN: 2,
		excludedPaths: [],
	};
	const manager = new BackupManager();
	const pending = manager.executeBackup(vault, "new", settings);
	settings.retentionKeepLastN = 1;
	settings.excludedPaths.push("note.md");
	const output = await pending;
	assert.equal((await readZip(output)).get("note.md").toString(), "content");
	assert.equal(await fs.readFile(oldBackup, "utf8"), "old");
	assert.notEqual(await manager.executeBackup(vault, "new", settings), null);
	await assert.rejects(fs.stat(oldBackup), { code: "ENOENT" });
	assert.equal(await fs.readFile(otherVault, "utf8"), "unrelated");
});

for (const [mode, keepLastN, keepDays, expected] of [
	["keepLastN", 2, 0, [0, 1]],
	["keepDays", 0, 5, [0, 1]],
	["and", 1, 5, [0]],
	["or", 1, 5, [0, 1]],
	["and", 0, 5, [0, 1]],
	["or", 0, 5, [0, 1]],
	["and", 1, 0, [0]],
	["or", 1, 0, [0]],
	["and", 3, 2, [0]],
	["or", 3, 2, [0, 1, 2]],
	["keepLastN", 0, 0, [0, 1, 2]],
	["keepDays", 0, 0, [0, 1, 2]],
	["and", 0, 0, [0, 1, 2]],
	["or", 0, 0, [0, 1, 2]],
]) {
	test(`retention ${mode} with count ${keepLastN} and days ${keepDays}`, async (t) => {
		const directory = await fs.mkdtemp(join(tmpdir(), "vault-backup-retention-"));
		t.after(() => fs.rm(directory, { recursive: true, force: true }));
		const ages = [1, 3, 10];
		const filenames = [
			"backup_2026-10-01_120000.zip",
			"backup_2026-11-01_120000.zip",
			"backup_2026-12-01_120000.zip",
		];
		for (const [index, age] of ages.entries()) {
			const filename = join(directory, filenames[index]);
			await fs.writeFile(filename, "backup");
			const created = new Date(Date.now() - age * 24 * 60 * 60 * 1000);
			await fs.utimes(filename, created, created);
		}
		await fs.writeFile(join(directory, "other.zip"), "unrelated");
		const settings = {
			...DEFAULT_SETTINGS,
			filenameTemplate: "backup_{{datetime}}",
			retentionMode: mode,
			retentionKeepLastN: keepLastN,
			retentionKeepDays: keepDays,
		};
		assert.equal(await applyRetentionPolicy(directory, settings, "Work"), 3 - expected.length);
		const remaining = await listBackupFiles(directory, settings.filenameTemplate, "Work");
		assert.deepEqual(remaining.map((backup) => backup.filename), expected.map((i) => filenames[i]));
		assert.equal(await fs.readFile(join(directory, "other.zip"), "utf8"), "unrelated");
	});
}
