# Obsidian Jira Link

An [Obsidian](https://obsidian.md) plugin that detects Jira ticket references (e.g. `ABC-1234`) in your notes, converts them into clickable links, and displays live status badges inline.

Works in both **reading view** and **live preview/edit view**. Desktop only.

## Features

- **Auto-linking** — detects Jira-style ticket IDs (2+ uppercase letters, a dash, and 1+ digits) and turns them into clickable links to your Jira instance
- **Inline status badges** — shows the ticket's current status next to the link, with configurable emoji and color per status name
- **Auto-polling** — non-terminal tickets are re-checked on a configurable interval
- **Smart suppression** — skips badges when a ticket ID is followed by `/`, `\`, `-`, `_`, or `:` (so branch names like `FX-1234/dh/foo` and identifiers like `FX-1234-bar` don't get badges)
- **Respects existing markup** — won't double-link inside existing links or inline/fenced code

## Prerequisites

This plugin shells out to the [Atlassian CLI (`atl`)](https://developer.atlassian.com/cloud/acli/) to fetch ticket status, so `atl` must be installed and authenticated on your machine.

```bash
atl auth login
```

Because it depends on a local CLI binary, the plugin is **desktop only** — it will not run on Obsidian mobile.

## Installation

### Manual

1. Download the latest release (`main.js`, `manifest.json`, `styles.css`) from the [Releases](https://github.com/dhughes/obsidian-jira-link-plugin/releases) page
2. Create a folder at `<your-vault>/.obsidian/plugins/jira-link/`
3. Copy the downloaded files into that folder
4. Enable the plugin in Obsidian under **Settings → Community plugins**

### From source

```bash
git clone https://github.com/dhughes/obsidian-jira-link-plugin.git
cd obsidian-jira-link-plugin
npm install
npm run build
```

Then copy `main.js`, `manifest.json`, and `styles.css` into your vault's plugin folder as described above.

## Configuration

1. Open **Settings** > **Community plugins** > **Jira Link**
2. Set your **Jira base URL** (e.g. `https://mycompany.atlassian.net/browse`)
3. Optionally configure emoji and color for each status name (e.g. "In Progress" → 🟡, "Done" → ✅)

Ticket IDs like `PROJ-123` will now link to `https://mycompany.atlassian.net/browse/PROJ-123` and display the live status alongside.

## Usage

Just write Jira ticket IDs naturally in your notes:

```markdown
Fixed the login bug described in AUTH-456.
See BACKEND-12 and FRONTEND-99 for related work.
```

Each ticket ID automatically becomes a clickable link — no special syntax needed.

## Development

```bash
# Install dependencies
npm install

# Build for development (watches for changes)
npm run dev

# Build for production
npm run build
```

## License

[MIT](LICENSE)
