import { requestUrl, type RequestUrlResponse } from "obsidian";
import type { JiraStatus } from "./types";

export interface JiraApiCredentials {
	baseUrl: string;
	email: string;
	apiToken: string;
}

export type JiraFetchErrorReason =
	| "missing_credentials"
	| "unauthorized"
	| "not_found"
	| "rate_limited"
	| "network"
	| "parse"
	| "server_error"
	| "unknown";

export class JiraFetchError extends Error {
	constructor(
		public reason: JiraFetchErrorReason,
		message: string,
		public status?: number
	) {
		super(message);
		this.name = "JiraFetchError";
	}
}

interface IssueResponse {
	fields?: {
		status?: {
			name?: string;
			statusCategory?: { key?: string };
		};
	};
}

interface StatusListItem {
	name?: string;
}

// utf8-safe base64 — works in both desktop (Electron) and mobile (Capacitor),
// unlike Buffer which is Node-only.
function base64Utf8(input: string): string {
	return btoa(unescape(encodeURIComponent(input)));
}

function authHeader(creds: JiraApiCredentials): string {
	return `Basic ${base64Utf8(`${creds.email}:${creds.apiToken}`)}`;
}

// Tolerate trailing slashes and a legacy "/browse" suffix from the old plugin version.
export function normalizedBaseUrl(baseUrl: string): string {
	return baseUrl.replace(/\/+$/, "").replace(/\/browse$/, "");
}

function ensureCreds(creds: JiraApiCredentials): void {
	if (!creds.baseUrl || !creds.email || !creds.apiToken) {
		throw new JiraFetchError(
			"missing_credentials",
			"Jira base URL, email, and API token must all be configured in settings"
		);
	}
}

async function call<T>(creds: JiraApiCredentials, path: string): Promise<T> {
	ensureCreds(creds);
	const url = `${normalizedBaseUrl(creds.baseUrl)}${path}`;

	let response: RequestUrlResponse;
	try {
		response = await requestUrl({
			url,
			method: "GET",
			headers: {
				Authorization: authHeader(creds),
				Accept: "application/json",
			},
			throw: false,
		});
	} catch (e) {
		throw new JiraFetchError(
			"network",
			`Network error: ${(e as Error).message}`
		);
	}

	if (response.status === 401 || response.status === 403) {
		throw new JiraFetchError(
			"unauthorized",
			"Invalid email/API token or insufficient permissions",
			response.status
		);
	}
	if (response.status === 404) {
		throw new JiraFetchError("not_found", "Not found", 404);
	}
	if (response.status === 429) {
		throw new JiraFetchError("rate_limited", "Rate limited by Jira", 429);
	}
	if (response.status >= 500) {
		throw new JiraFetchError(
			"server_error",
			`Jira returned ${response.status}`,
			response.status
		);
	}
	if (response.status >= 400) {
		throw new JiraFetchError(
			"unknown",
			`Unexpected status ${response.status}`,
			response.status
		);
	}

	try {
		return response.json as T;
	} catch (e) {
		throw new JiraFetchError(
			"parse",
			`Failed to parse Jira response: ${(e as Error).message}`
		);
	}
}

export async function fetchTicketStatus(
	creds: JiraApiCredentials,
	ticketId: string
): Promise<JiraStatus> {
	const data = await call<IssueResponse>(
		creds,
		`/rest/api/3/issue/${encodeURIComponent(ticketId)}?fields=status`
	);
	const status = data.fields?.status;
	const name = status?.name || "Unknown";
	const categoryKey = status?.statusCategory?.key || "unknown";
	return {
		name,
		categoryKey,
		isTerminal: categoryKey === "done",
		lastFetched: Date.now(),
	};
}

interface MyselfResponse {
	displayName?: string;
	emailAddress?: string;
}

export async function testConnection(
	creds: JiraApiCredentials
): Promise<{ displayName: string; email: string }> {
	const data = await call<MyselfResponse>(creds, "/rest/api/3/myself");
	return {
		displayName: data.displayName || "(unknown)",
		email: data.emailAddress || "(unknown)",
	};
}

export async function fetchAllStatuses(
	creds: JiraApiCredentials
): Promise<string[]> {
	const data = await call<StatusListItem[]>(creds, "/rest/api/3/status");
	const names = new Set<string>();
	for (const s of data) {
		if (s?.name) names.add(s.name);
	}
	return [...names].sort();
}
