import { Plugin, MarkdownPostProcessorContext } from "obsidian";
import {
	ViewPlugin,
	ViewUpdate,
	DecorationSet,
	Decoration,
	EditorView,
	WidgetType,
} from "@codemirror/view";
import { RangeSetBuilder } from "@codemirror/state";
import {
	JiraLinkSettings,
	DEFAULT_SETTINGS,
	JiraLinkSettingTab,
} from "./settings";

// Matches Jira-style ticket IDs: 2+ uppercase letters, dash, 1+ digits
const TICKET_REGEX = /\b[A-Z]{2,}-\d+\b/g;

export default class JiraLinkPlugin extends Plugin {
	settings: JiraLinkSettings = DEFAULT_SETTINGS;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new JiraLinkSettingTab(this.app, this));

		// Reading view: post-process rendered markdown
		this.registerMarkdownPostProcessor(
			(el: HTMLElement, _ctx: MarkdownPostProcessorContext) => {
				this.processElement(el);
			}
		);

		// Live/edit view: CodeMirror 6 editor extension
		this.registerEditorExtension(this.buildEditorExtension());
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData()
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	/**
	 * Build the URL for a given ticket ID.
	 */
	private ticketUrl(ticketId: string): string {
		return `${this.settings.baseUrl}/${ticketId}`;
	}

	/**
	 * Walk all text nodes in `el` and wrap ticket references in <a> links.
	 * Skips text nodes that are already inside an anchor or code element.
	 */
	private processElement(el: HTMLElement) {
		if (!this.settings.baseUrl) return;

		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const nodesToReplace: { node: Text; fragment: DocumentFragment }[] = [];

		let textNode: Text | null;
		while ((textNode = walker.nextNode() as Text | null)) {
			// Skip if already inside a link or code block
			if (this.isInsideLinkOrCode(textNode)) continue;

			const text = textNode.textContent || "";
			TICKET_REGEX.lastIndex = 0;
			if (!TICKET_REGEX.test(text)) continue;

			// Build a document fragment with links replacing ticket IDs
			const fragment = document.createDocumentFragment();
			TICKET_REGEX.lastIndex = 0;
			let lastIndex = 0;
			let match: RegExpExecArray | null;

			while ((match = TICKET_REGEX.exec(text)) !== null) {
				// Text before the match
				if (match.index > lastIndex) {
					fragment.appendChild(
						document.createTextNode(
							text.slice(lastIndex, match.index)
						)
					);
				}

				// The link
				const anchor = document.createElement("a");
				anchor.href = this.ticketUrl(match[0]);
				anchor.textContent = match[0];
				anchor.addClass("jira-link-ticket");
				anchor.setAttr("target", "_blank");
				anchor.setAttr("rel", "noopener noreferrer");
				fragment.appendChild(anchor);

				lastIndex = match.index + match[0].length;
			}

			// Remaining text after last match
			if (lastIndex < text.length) {
				fragment.appendChild(
					document.createTextNode(text.slice(lastIndex))
				);
			}

			nodesToReplace.push({ node: textNode, fragment });
		}

		// Replace nodes (done after walking to avoid mutating during traversal)
		for (const { node, fragment } of nodesToReplace) {
			node.parentNode?.replaceChild(fragment, node);
		}
	}

	/**
	 * Check if a node is inside an <a>, <code>, or <pre> element.
	 */
	private isInsideLinkOrCode(node: Node): boolean {
		let parent = node.parentElement;
		while (parent) {
			const tag = parent.tagName.toLowerCase();
			if (tag === "a" || tag === "code" || tag === "pre") return true;
			parent = parent.parentElement;
		}
		return false;
	}

	/**
	 * Build a CodeMirror 6 ViewPlugin that decorates ticket IDs in the editor.
	 */
	private buildEditorExtension() {
		const plugin = this;

		class JiraTicketWidget extends WidgetType {
			private ticketId: string;

			constructor(ticketId: string) {
				super();
				this.ticketId = ticketId;
			}

			toDOM(): HTMLElement {
				const span = document.createElement("a");
				span.textContent = this.ticketId;
				span.className = "jira-link-ticket cm-underline";
				span.href = plugin.ticketUrl(this.ticketId);
				span.setAttr("target", "_blank");
				span.setAttr("rel", "noopener noreferrer");
				return span;
			}

			eq(other: JiraTicketWidget): boolean {
				return this.ticketId === other.ticketId;
			}
		}

		return ViewPlugin.fromClass(
			class {
				decorations: DecorationSet;

				constructor(view: EditorView) {
					this.decorations = this.buildDecorations(view);
				}

				update(update: ViewUpdate) {
					if (
						update.docChanged ||
						update.viewportChanged
					) {
						this.decorations = this.buildDecorations(
							update.view
						);
					}
				}

				buildDecorations(view: EditorView): DecorationSet {
					const builder = new RangeSetBuilder<Decoration>();

					if (!plugin.settings.baseUrl) return builder.finish();

					for (const { from, to } of view.visibleRanges) {
						const text = view.state.doc.sliceString(from, to);
						TICKET_REGEX.lastIndex = 0;
						let match: RegExpExecArray | null;

						while (
							(match = TICKET_REGEX.exec(text)) !== null
						) {
							const start = from + match.index;
							const end = start + match[0].length;

							// Check if this ticket is inside a markdown link
							// Look for patterns like [text](url) or [ABC-123](url)
							// by checking surrounding context
							const lineAt =
								view.state.doc.lineAt(start);
							const lineText = lineAt.text;
							const posInLine =
								start - lineAt.from;

							if (
								this.isInsideMarkdownLink(
									lineText,
									posInLine,
									match[0].length
								)
							) {
								continue;
							}

							builder.add(
								start,
								end,
								Decoration.replace({
									widget: new JiraTicketWidget(
										match[0]
									),
								})
							);
						}
					}

					return builder.finish();
				}

				/**
				 * Check if the position in the line is already inside a markdown link
				 * syntax like [text](url) or already part of a URL.
				 */
				isInsideMarkdownLink(
					lineText: string,
					pos: number,
					len: number
				): boolean {
					// Check if inside []() link syntax
					// Look for [...](...) pattern that encompasses our position
					const linkRegex =
						/\[([^\]]*)\]\(([^)]*)\)/g;
					let linkMatch: RegExpExecArray | null;
					while (
						(linkMatch = linkRegex.exec(lineText)) !==
						null
					) {
						const linkStart = linkMatch.index;
						const linkEnd =
							linkStart + linkMatch[0].length;
						if (pos >= linkStart && pos + len <= linkEnd) {
							return true;
						}
					}

					// Check if inside a bare URL (http:// or https://)
					const urlRegex =
						/https?:\/\/[^\s)>\]]+/g;
					let urlMatch: RegExpExecArray | null;
					while (
						(urlMatch = urlRegex.exec(lineText)) !== null
					) {
						const urlStart = urlMatch.index;
						const urlEnd =
							urlStart + urlMatch[0].length;
						if (
							pos >= urlStart &&
							pos + len <= urlEnd
						) {
							return true;
						}
					}

					// Check if inside inline code backticks
					let inCode = false;
					for (let i = 0; i < lineText.length; i++) {
						if (lineText[i] === "`") {
							inCode = !inCode;
						}
						if (
							i >= pos &&
							i < pos + len &&
							inCode
						) {
							return true;
						}
					}

					return false;
				}
			},
			{
				decorations: (v) => v.decorations,
			}
		);
	}
}
