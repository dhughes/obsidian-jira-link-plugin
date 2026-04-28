import { Plugin, MarkdownPostProcessorContext, MarkdownView } from "obsidian";
import {
	ViewPlugin,
	ViewUpdate,
	DecorationSet,
	Decoration,
	EditorView,
	WidgetType,
} from "@codemirror/view";
import { RangeSetBuilder, StateEffect } from "@codemirror/state";
import {
	JiraLinkSettings,
	DEFAULT_SETTINGS,
	JiraLinkSettingTab,
} from "./settings";
import { fetchTicketStatus, JiraFetchError, normalizedBaseUrl } from "./api";
import type { JiraStatus } from "./types";

// Matches Jira-style ticket IDs: 2+ uppercase letters, dash, 1+ digits
const TICKET_REGEX = /\b[A-Z]{2,}-\d+\b/g;

// Characters that, when immediately after a match, indicate the ID is part of a
// larger identifier (branch names like FX-1234/dh/foo, paths, scoped refs,
// continuations like FX-1234-foo) rather than a standalone ticket reference.
// In those cases we suppress both the link and the badge — leave the text untouched.
// Sentence punctuation like "FX-1234." is intentionally not in this set.
const TICKET_SUPPRESS_CHARS = new Set(["/", "\\", "-", "_", ":"]);

// Palette for auto-assigned status colors. Drawn from Atlassian's design system —
// medium saturation, pre-vetted to read well on both dark and light themes.
const AUTO_COLOR_PALETTE = [
	"#5C9DFF", // blue
	"#36B37E", // green
	"#FF8B00", // orange
	"#FF5630", // red
	"#6554C0", // purple
	"#00B8D9", // teal
	"#FFAB00", // yellow
	"#998DD9", // lavender
	"#79E2F2", // sky
	"#57D9A3", // mint
	"#FFC400", // amber
	"#EF7C00", // deep orange
];

function pickAutoColor(used: Set<string>): string {
	// Prefer unused colors; fall back to random if the palette is exhausted.
	const unused = AUTO_COLOR_PALETTE.filter((c) => !used.has(c));
	const pool = unused.length > 0 ? unused : AUTO_COLOR_PALETTE;
	return pool[Math.floor(Math.random() * pool.length)]!;
}

const jiraStatusUpdateEffect = StateEffect.define<null>();

export default class JiraLinkPlugin extends Plugin {
	settings: JiraLinkSettings = DEFAULT_SETTINGS;
	statusCache = new Map<string, JiraStatus>();
	private pendingFetches = new Set<string>();
	// Transient errors (auth, network, parse) — render `?` badge with retry button.
	private failedFetches = new Set<string>();
	// 404s — the ID matched our regex but isn't a real Jira ticket. Render as plain text, no badge.
	private notTickets = new Set<string>();
	private pollIntervalId: number | null = null;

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

		this.startPolling();
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData()
		);
		if (this.settings.pollIntervalSeconds < 60) {
			this.settings.pollIntervalSeconds = 60;
		}
	}

	startPolling() {
		if (this.pollIntervalId !== null) {
			window.clearInterval(this.pollIntervalId);
		}
		const ms = this.settings.pollIntervalSeconds * 1000;
		this.pollIntervalId = this.registerInterval(
			window.setInterval(() => this.pollAllTickets(), ms)
		);
	}

	restartPolling() {
		this.startPolling();
	}

	private async pollAllTickets() {
		const entries = [...this.statusCache.entries()];
		for (const [ticketId, status] of entries) {
			if (status.isTerminal) continue;
			await this.triggerFetch(ticketId);
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	private ticketUrl(ticketId: string): string {
		const base = normalizedBaseUrl(this.settings.baseUrl);
		return `${base}/browse/${ticketId}`;
	}

	// ── Status fetching ──────────────────────────────────────────────

	getStatus(ticketId: string): JiraStatus | null {
		if (this.failedFetches.has(ticketId) || this.notTickets.has(ticketId)) {
			return null;
		}
		const cached = this.statusCache.get(ticketId);
		if (!cached && !this.pendingFetches.has(ticketId)) {
			this.triggerFetch(ticketId);
		}
		return cached ?? null;
	}

	isNotTicket(ticketId: string): boolean {
		return this.notTickets.has(ticketId);
	}

	private async triggerFetch(ticketId: string) {
		if (this.pendingFetches.has(ticketId)) return;
		this.pendingFetches.add(ticketId);

		try {
			const status = await fetchTicketStatus(
				{
					baseUrl: this.settings.baseUrl,
					email: this.settings.email,
					apiToken: this.settings.apiToken,
				},
				ticketId
			);
			this.statusCache.set(ticketId, status);
			await this.recordSeenStatus(status.name);
			this.refreshAllDecorations();
		} catch (e) {
			if (e instanceof JiraFetchError && e.reason === "not_found") {
				// Not actually a Jira ticket — strip any link/badge we may have rendered.
				this.notTickets.add(ticketId);
			} else {
				console.warn(`[jira-link] failed to fetch ${ticketId}:`, e);
				this.failedFetches.add(ticketId);
			}
			this.refreshAllDecorations();
		} finally {
			this.pendingFetches.delete(ticketId);
		}
	}

	private async recordSeenStatus(name: string) {
		const isNewlySeen = !this.settings.seenStatuses.includes(name);
		const hasMapping = name in this.settings.statusMappings;

		if (!isNewlySeen && hasMapping) return;

		if (isNewlySeen) {
			this.settings.seenStatuses.push(name);
		}

		// First time we encounter a status with no existing mapping → auto-assign
		// a palette color so the badge has visual distinction immediately. The user
		// can edit or delete it later from the settings UI.
		if (!hasMapping) {
			const usedColors = new Set<string>();
			for (const m of Object.values(this.settings.statusMappings)) {
				if (m.color) usedColors.add(m.color);
			}
			this.settings.statusMappings[name] = {
				color: pickAutoColor(usedColors),
			};
		}

		await this.saveSettings();
	}

	refreshTicket(ticketId: string) {
		this.failedFetches.delete(ticketId);
		this.notTickets.delete(ticketId);
		this.statusCache.delete(ticketId);
		this.refreshAllDecorations();
		this.triggerFetch(ticketId);
	}

	refreshAllDecorations() {
		this.updateReadingViewBadges();
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (!(leaf.view instanceof MarkdownView)) return;
			const cm = (leaf.view.editor as any).cm as
				| EditorView
				| undefined;
			if (cm) {
				cm.dispatch({
					effects: jiraStatusUpdateEffect.of(null),
				});
			}
		});
	}

	// ── Reading View ─────────────────────────────────────────────────

	private processElement(el: HTMLElement) {
		if (!this.settings.baseUrl) return;

		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const nodesToReplace: { node: Text; fragment: DocumentFragment }[] = [];

		let textNode: Text | null;
		while ((textNode = walker.nextNode() as Text | null)) {
			if (this.isInsideLinkOrCode(textNode)) continue;

			const text = textNode.textContent || "";
			TICKET_REGEX.lastIndex = 0;
			if (!TICKET_REGEX.test(text)) continue;

			const fragment = document.createDocumentFragment();
			TICKET_REGEX.lastIndex = 0;
			let lastIndex = 0;
			let match: RegExpExecArray | null;

			while ((match = TICKET_REGEX.exec(text)) !== null) {
				if (match.index > lastIndex) {
					fragment.appendChild(
						document.createTextNode(
							text.slice(lastIndex, match.index)
						)
					);
				}

				const ticketId = match[0];
				const endIdx = match.index + ticketId.length;
				const nextChar = text[endIdx] ?? "";

				// Skip if it's a confirmed-not-a-ticket OR the next char tells us
				// this is part of a larger identifier (branch name, path, etc.).
				if (
					this.notTickets.has(ticketId) ||
					this.shouldSuppressTicket(nextChar)
				) {
					fragment.appendChild(document.createTextNode(ticketId));
					lastIndex = endIdx;
					continue;
				}

				const anchor = document.createElement("a");
				anchor.href = this.ticketUrl(ticketId);
				anchor.textContent = ticketId;
				anchor.addClass("jira-link-ticket");
				anchor.dataset.ticketId = ticketId;
				anchor.setAttr("target", "_blank");
				anchor.setAttr("rel", "noopener noreferrer");
				fragment.appendChild(anchor);

				const badge = document.createElement("span");
				badge.className = "jira-link-badge";
				badge.dataset.ticketId = ticketId;
				this.renderBadge(badge, this.getStatus(ticketId), ticketId);
				fragment.appendChild(badge);

				lastIndex = endIdx;
			}

			if (lastIndex < text.length) {
				fragment.appendChild(
					document.createTextNode(text.slice(lastIndex))
				);
			}

			nodesToReplace.push({ node: textNode, fragment });
		}

		for (const { node, fragment } of nodesToReplace) {
			node.parentNode?.replaceChild(fragment, node);
		}
	}

	private isInsideLinkOrCode(node: Node): boolean {
		let parent = node.parentElement;
		while (parent) {
			const tag = parent.tagName.toLowerCase();
			if (tag === "a" || tag === "code" || tag === "pre") return true;
			parent = parent.parentElement;
		}
		return false;
	}

	private updateReadingViewBadges() {
		// First pass: unwind anchors + sibling badges for anything we now know isn't a ticket.
		const anchors = document.querySelectorAll<HTMLAnchorElement>(
			"a.jira-link-ticket[data-ticket-id]"
		);
		anchors.forEach((anchor) => {
			const ticketId = anchor.dataset.ticketId;
			if (!ticketId || !this.notTickets.has(ticketId)) return;
			const next = anchor.nextElementSibling;
			if (
				next &&
				next.classList.contains("jira-link-badge") &&
				(next as HTMLElement).dataset.ticketId === ticketId
			) {
				next.remove();
			}
			anchor.replaceWith(document.createTextNode(ticketId));
		});

		// Second pass: refresh remaining badges in place.
		const badges =
			document.querySelectorAll<HTMLElement>(".jira-link-badge");
		badges.forEach((badge) => {
			const ticketId = badge.dataset.ticketId;
			if (!ticketId) return;
			this.renderBadge(badge, this.statusCache.get(ticketId) ?? null, ticketId);
		});
	}

	// ── Badge Rendering (shared) ─────────────────────────────────────

	private shouldSuppressTicket(nextChar: string): boolean {
		return TICKET_SUPPRESS_CHARS.has(nextChar);
	}

	renderBadge(
		badge: HTMLElement,
		status: JiraStatus | null,
		ticketId: string
	) {
		badge.empty();
		badge.dataset.ticketId = ticketId;

		if (this.failedFetches.has(ticketId)) {
			this.appendStatusText(badge, "?", undefined, "jira-link-failed");
			this.appendRefreshButton(badge, ticketId);
			return;
		}

		if (!status) {
			this.appendStatusText(badge, "⏳", undefined, "jira-link-loading");
			return;
		}

		const mapping = this.settings.statusMappings[status.name];
		const emoji = mapping?.emoji;
		const color = mapping?.color;

		const content = emoji ? `${emoji} ${status.name}` : status.name;
		this.appendStatusText(badge, content, color);
		this.appendRefreshButton(badge, ticketId);
	}

	private appendStatusText(
		badge: HTMLElement,
		text: string,
		color?: string,
		extraClass?: string
	) {
		badge.appendChild(document.createTextNode(" "));
		const span = document.createElement("span");
		span.className = "jira-link-status";
		if (extraClass) span.classList.add(extraClass);
		if (color) span.style.color = color;
		span.textContent = text;
		badge.appendChild(span);
	}

	private appendRefreshButton(badge: HTMLElement, ticketId: string) {
		const btn = document.createElement("span");
		btn.className = "jira-link-refresh";
		btn.textContent = "↻";
		btn.setAttribute("aria-label", "Refresh Jira status");
		btn.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.refreshTicket(ticketId);
		});
		badge.appendChild(btn);
	}

	// ── Edit View (CodeMirror 6) ─────────────────────────────────────

	private buildEditorExtension() {
		const plugin = this;

		class JiraTicketWidget extends WidgetType {
			private ticketId: string;

			constructor(ticketId: string) {
				super();
				this.ticketId = ticketId;
			}

			toDOM(): HTMLElement {
				const a = document.createElement("a");
				a.textContent = this.ticketId;
				a.className = "jira-link-ticket cm-underline";
				a.href = plugin.ticketUrl(this.ticketId);
				a.setAttr("target", "_blank");
				a.setAttr("rel", "noopener noreferrer");
				return a;
			}

			eq(other: JiraTicketWidget): boolean {
				return this.ticketId === other.ticketId;
			}
		}

		class JiraStatusBadgeWidget extends WidgetType {
			private ticketId: string;
			private hash: string;

			constructor(ticketId: string) {
				super();
				this.ticketId = ticketId;
				const status = plugin.statusCache.get(ticketId);
				const failed = plugin.failedFetches.has(ticketId);
				const mapping =
					status &&
					plugin.settings.statusMappings[status.name];
				this.hash = failed
					? "failed"
					: status
						? `${status.name}|${mapping?.emoji ?? ""}|${mapping?.color ?? ""}`
						: "loading";
			}

			toDOM(): HTMLElement {
				const badge = document.createElement("span");
				badge.className = "jira-link-badge";
				plugin.renderBadge(
					badge,
					plugin.statusCache.get(this.ticketId) ?? null,
					this.ticketId
				);
				return badge;
			}

			eq(other: JiraStatusBadgeWidget): boolean {
				return (
					this.ticketId === other.ticketId &&
					this.hash === other.hash
				);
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
						update.viewportChanged ||
						update.transactions.some((tr) =>
							tr.effects.some((e) =>
								e.is(jiraStatusUpdateEffect)
							)
						)
					) {
						this.decorations = this.buildDecorations(update.view);
					}
				}

				buildDecorations(view: EditorView): DecorationSet {
					type Entry =
						| { kind: "link"; from: number; to: number; ticketId: string }
						| { kind: "badge"; at: number; ticketId: string };

					const entries: Entry[] = [];

					if (!plugin.settings.baseUrl) {
						return new RangeSetBuilder<Decoration>().finish();
					}

					for (const { from, to } of view.visibleRanges) {
						const text = view.state.doc.sliceString(from, to);
						TICKET_REGEX.lastIndex = 0;
						let match: RegExpExecArray | null;

						while ((match = TICKET_REGEX.exec(text)) !== null) {
							const start = from + match.index;
							const end = start + match[0].length;
							const ticketId = match[0];

							const lineAt = view.state.doc.lineAt(start);
							const lineText = lineAt.text;
							const posInLine = start - lineAt.from;

							if (
								this.isInsideMarkdownLink(
									lineText,
									posInLine,
									ticketId.length
								)
							) {
								continue;
							}

							const nextChar = view.state.doc.sliceString(
								end,
								end + 1
							);

							// Skip confirmed-not-a-tickets and IDs that are part of a
							// larger identifier (e.g. branch name, path).
							if (
								plugin.isNotTicket(ticketId) ||
								plugin.shouldSuppressTicket(nextChar)
							) {
								continue;
							}

							entries.push({
								kind: "link",
								from: start,
								to: end,
								ticketId,
							});

							// Trigger fetch so badge gets data
							plugin.getStatus(ticketId);

							entries.push({
								kind: "badge",
								at: end,
								ticketId,
							});
						}
					}

					// Sort by position (replace's `from`, badge's `at`)
					entries.sort((a, b) => {
						const aPos = a.kind === "link" ? a.from : a.at;
						const bPos = b.kind === "link" ? b.from : b.at;
						return aPos - bPos;
					});

					const builder = new RangeSetBuilder<Decoration>();
					for (const entry of entries) {
						if (entry.kind === "link") {
							builder.add(
								entry.from,
								entry.to,
								Decoration.replace({
									widget: new JiraTicketWidget(
										entry.ticketId
									),
								})
							);
						} else {
							builder.add(
								entry.at,
								entry.at,
								Decoration.widget({
									widget: new JiraStatusBadgeWidget(
										entry.ticketId
									),
									side: 1,
								})
							);
						}
					}

					return builder.finish();
				}

				isInsideMarkdownLink(
					lineText: string,
					pos: number,
					len: number
				): boolean {
					const linkRegex = /\[([^\]]*)\]\(([^)]*)\)/g;
					let linkMatch: RegExpExecArray | null;
					while (
						(linkMatch = linkRegex.exec(lineText)) !== null
					) {
						const linkStart = linkMatch.index;
						const linkEnd = linkStart + linkMatch[0].length;
						if (pos >= linkStart && pos + len <= linkEnd) {
							return true;
						}
					}

					const urlRegex = /https?:\/\/[^\s)>\]]+/g;
					let urlMatch: RegExpExecArray | null;
					while ((urlMatch = urlRegex.exec(lineText)) !== null) {
						const urlStart = urlMatch.index;
						const urlEnd = urlStart + urlMatch[0].length;
						if (pos >= urlStart && pos + len <= urlEnd) {
							return true;
						}
					}

					let inCode = false;
					for (let i = 0; i < lineText.length; i++) {
						if (lineText[i] === "`") {
							inCode = !inCode;
						}
						if (i >= pos && i < pos + len && inCode) {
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
