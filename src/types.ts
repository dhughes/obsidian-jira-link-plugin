export interface JiraStatus {
	name: string;
	categoryKey: string;
	isTerminal: boolean;
	lastFetched: number;
}

export interface StatusMapping {
	emoji?: string;
	color?: string;
}
