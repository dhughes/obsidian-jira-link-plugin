import { App, PluginSettingTab, Setting } from "obsidian";
import type JiraLinkPlugin from "./main";

export interface JiraLinkSettings {
	baseUrl: string;
}

export const DEFAULT_SETTINGS: JiraLinkSettings = {
	baseUrl: "",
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

		new Setting(containerEl)
			.setName("Jira base URL")
			.setDesc(
				"The base URL of your Jira instance (e.g. https://mycompany.atlassian.net/browse). " +
				"Ticket IDs will be appended to this URL."
			)
			.addText((text) =>
				text
					.setPlaceholder("https://mycompany.atlassian.net/browse")
					.setValue(this.plugin.settings.baseUrl)
					.onChange(async (value) => {
						this.plugin.settings.baseUrl = value.replace(/\/+$/, "");
						await this.plugin.saveSettings();
					})
			);
	}
}
