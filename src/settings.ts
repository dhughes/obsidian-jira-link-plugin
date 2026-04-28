import { App, Notice, PluginSettingTab, Setting, type TextComponent } from "obsidian";
import type JiraLinkPlugin from "./main";
import type { StatusMapping } from "./types";
import { fetchAllStatuses, JiraFetchError, testConnection } from "./api";

// Returns the first grapheme cluster — emoji-aware, ZWJ-aware, flag-aware.
// "✅sadfd" → "✅", "👨‍💻" → "👨‍💻", "" → "".
function firstGrapheme(s: string): string {
	if (!s) return "";
	const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
	const first = segmenter.segment(s)[Symbol.iterator]().next();
	return first.done ? "" : first.value.segment;
}

export interface JiraLinkSettings {
	baseUrl: string;
	email: string;
	apiToken: string;
	pollIntervalSeconds: number;
	seenStatuses: string[];
	knownStatuses: string[];
	statusMappings: Record<string, StatusMapping>;
}

export const DEFAULT_SETTINGS: JiraLinkSettings = {
	baseUrl: "",
	email: "",
	apiToken: "",
	pollIntervalSeconds: 300,
	seenStatuses: [],
	knownStatuses: [],
	statusMappings: {},
};

export class JiraLinkSettingTab extends PluginSettingTab {
	plugin: JiraLinkPlugin;

	constructor(app: App, plugin: JiraLinkPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h3", { text: "Atlassian Cloud connection" });
		containerEl.createEl("p", {
			text:
				"This plugin works with Atlassian Cloud only (e.g. https://yourcompany.atlassian.net). " +
				"It does not support Jira Server or Data Center.",
			cls: "setting-item-description",
		});

		new Setting(containerEl)
			.setName("Jira base URL")
			.setDesc(
				"The base URL of your Atlassian Cloud instance (e.g. https://mycompany.atlassian.net). " +
				"Do not include /browse — the plugin appends it automatically when building ticket links."
			)
			.addText((text) =>
				text
					.setPlaceholder("https://mycompany.atlassian.net")
					.setValue(this.plugin.settings.baseUrl)
					.onChange(async (value) => {
						this.plugin.settings.baseUrl = value
							.replace(/\/+$/, "")
							.replace(/\/browse$/, "");
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Email")
			.setDesc("The email address associated with your Atlassian account.")
			.addText((text) =>
				text
					.setPlaceholder("you@company.com")
					.setValue(this.plugin.settings.email)
					.onChange(async (value) => {
						this.plugin.settings.email = value.trim();
						await this.plugin.saveSettings();
					})
			);

		let tokenComponent: TextComponent | undefined;
		new Setting(containerEl)
			.setName("API token")
			.setDesc(
				"Create one at https://id.atlassian.com/manage-profile/security/api-tokens. " +
				"Stored unencrypted in this vault's plugin data."
			)
			.addText((text) => {
				tokenComponent = text;
				text.inputEl.type = "password";
				text.inputEl.autocomplete = "off";
				text
					.setPlaceholder("paste API token")
					.setValue(this.plugin.settings.apiToken)
					.onChange(async (value) => {
						this.plugin.settings.apiToken = value.trim();
						await this.plugin.saveSettings();
					});
			})
			.addExtraButton((btn) => {
				btn
					.setIcon("eye")
					.setTooltip("Show token")
					.onClick(() => {
						if (!tokenComponent) return;
						const isHidden = tokenComponent.inputEl.type === "password";
						tokenComponent.inputEl.type = isHidden ? "text" : "password";
						btn.setIcon(isHidden ? "eye-off" : "eye");
						btn.setTooltip(isHidden ? "Hide token" : "Show token");
					});
			});

		new Setting(containerEl)
			.setName("Test connection")
			.setDesc("Verify your base URL, email, and API token by hitting Jira's /myself endpoint.")
			.addButton((btn) =>
				btn
					.setButtonText("Test")
					.onClick(async () => {
						btn.setDisabled(true);
						btn.setButtonText("Testing…");
						try {
							const me = await testConnection({
								baseUrl: this.plugin.settings.baseUrl,
								email: this.plugin.settings.email,
								apiToken: this.plugin.settings.apiToken,
							});
							new Notice(`✓ Connected as ${me.displayName} (${me.email})`);
						} catch (e) {
							const msg =
								e instanceof JiraFetchError
									? e.message
									: (e as Error).message;
							new Notice(`✗ Connection failed: ${msg}`, 8000);
						} finally {
							btn.setDisabled(false);
							btn.setButtonText("Test");
						}
					})
			);

		containerEl.createEl("h3", { text: "Polling" });

		new Setting(containerEl)
			.setName("Poll interval (seconds)")
			.setDesc(
				"How often to re-check status for non-terminal tickets. Minimum 60 seconds."
			)
			.addText((text) =>
				text
					.setPlaceholder("300")
					.setValue(
						String(this.plugin.settings.pollIntervalSeconds)
					)
					.onChange(async (value) => {
						const num = parseInt(value, 10);
						if (!isNaN(num) && num >= 60) {
							this.plugin.settings.pollIntervalSeconds = num;
							await this.plugin.saveSettings();
							this.plugin.restartPolling();
						}
					})
			);

		containerEl.createEl("h3", { text: "Status badges" });
		containerEl.createEl("p", {
			text:
				"Customize how each Jira status appears next to ticket IDs. " +
				"Set an emoji or character and/or a color; leave both empty to show the status name as plain text.",
			cls: "setting-item-description",
		});

		new Setting(containerEl)
			.setName("Refresh statuses")
			.setDesc(
				"Fetch the list of available statuses from your Jira instance. " +
				"Required before adding new mappings."
			)
			.addButton((btn) =>
				btn
					.setButtonText("Refresh")
					.onClick(async () => {
						btn.setDisabled(true);
						btn.setButtonText("Loading…");
						try {
							const statuses = await fetchAllStatuses({
								baseUrl: this.plugin.settings.baseUrl,
								email: this.plugin.settings.email,
								apiToken: this.plugin.settings.apiToken,
							});
							this.plugin.settings.knownStatuses = statuses;
							await this.plugin.saveSettings();
							new Notice(`✓ Loaded ${statuses.length} statuses`);
							this.display();
						} catch (e) {
							const msg =
								e instanceof JiraFetchError
									? e.message
									: (e as Error).message;
							new Notice(`✗ Failed to fetch statuses: ${msg}`, 8000);
						} finally {
							btn.setDisabled(false);
							btn.setButtonText("Refresh");
						}
					})
			);

		const configuredNames = Object.keys(this.plugin.settings.statusMappings).sort();

		for (const statusName of configuredNames) {
			const mapping =
				this.plugin.settings.statusMappings[statusName] || {};

			new Setting(containerEl)
				.setName(statusName)
				.addText((text) => {
					// Visual: pin width small (override Setting's flex layout)
					text.inputEl.style.flex = "0 0 auto";
					text.inputEl.style.width = "3em";
					// Logical cap: maxLength as cheap backstop, but real enforcement
					// happens in onChange via Intl.Segmenter (one grapheme cluster).
					text.inputEl.maxLength = 16;
					text
						.setPlaceholder("emoji")
						.setValue(mapping.emoji || "")
						.onChange(async (value) => {
							const truncated = firstGrapheme(value);
							if (truncated !== value) {
								text.setValue(truncated);
							}
							await this.updateMapping(statusName, {
								...this.plugin.settings.statusMappings[
									statusName
								],
								emoji: truncated || undefined,
							});
						});
				})
				.addColorPicker((picker) =>
					picker
						.setValue(mapping.color || "#999999")
						.onChange(async (value) => {
							await this.updateMapping(statusName, {
								...this.plugin.settings.statusMappings[
									statusName
								],
								color: value,
							});
						})
				)
				.addExtraButton((btn) =>
					btn
						.setIcon("trash")
						.setTooltip("Remove mapping")
						.onClick(async () => {
							delete this.plugin.settings.statusMappings[statusName];
							await this.plugin.saveSettings();
							this.plugin.refreshAllDecorations();
							this.display();
						})
				);
		}

		// Add-mapping row: dropdown of available statuses (knownStatuses ∪ seenStatuses,
		// minus those already configured). Falls back to instructional copy when empty.
		const allKnown = [
			...new Set([
				...this.plugin.settings.knownStatuses,
				...this.plugin.settings.seenStatuses,
			]),
		].sort();
		const unconfigured = allKnown.filter(
			(s) => !(s in this.plugin.settings.statusMappings)
		);

		if (unconfigured.length > 0) {
			let selected: string = unconfigured[0]!;
			new Setting(containerEl)
				.setName("Add a status mapping")
				.addDropdown((drop) => {
					for (const s of unconfigured) drop.addOption(s, s);
					drop.setValue(selected);
					drop.onChange((v) => {
						selected = v;
					});
				})
				.addButton((btn) =>
					btn
						.setButtonText("Add")
						.setCta()
						.onClick(async () => {
							this.plugin.settings.statusMappings[selected] = {};
							await this.plugin.saveSettings();
							this.display();
						})
				);
		} else if (allKnown.length === 0) {
			containerEl.createEl("p", {
				text: "No statuses available yet. Click Refresh above (or open a note containing a ticket) to populate this list.",
				cls: "setting-item-description",
			});
		} else {
			containerEl.createEl("p", {
				text: "All known statuses already have mappings configured.",
				cls: "setting-item-description",
			});
		}
	}

	private async updateMapping(
		statusName: string,
		mapping: StatusMapping
	): Promise<void> {
		this.plugin.settings.statusMappings[statusName] = mapping;
		await this.plugin.saveSettings();
		this.plugin.refreshAllDecorations();
	}
}
