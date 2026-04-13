# Obsidian Jira Link

Automatically converts Jira ticket references (e.g. `ABC-1234`) into clickable links to your Jira instance.

Works in both **reading view** and **live preview/edit view**.

## Features

- Detects Jira-style ticket IDs (2+ uppercase letters, a dash, and 1+ digits) anywhere in your notes
- Converts them into clickable links that open in your browser
- Works in both reading view (rendered markdown) and live preview (CodeMirror editor)
- Respects existing markdown links, URLs, and inline code — won't double-link or break formatting
- Configurable Jira base URL via settings

## Installation

### From Community Plugins (coming soon)

1. Open **Settings** > **Community plugins** > **Browse**
2. Search for **Jira Link**
3. Click **Install**, then **Enable**

### Manual Installation

1. Download the latest release from the [Releases](https://github.com/dhughes/obsidian-jira-link-plugin/releases) page
2. Extract `main.js`, `manifest.json`, and `styles.css` into your vault's `.obsidian/plugins/jira-link/` directory
3. Enable the plugin in **Settings** > **Community plugins**

## Configuration

1. Open **Settings** > **Community plugins** > **Jira Link**
2. Set your **Jira base URL** (e.g. `https://mycompany.atlassian.net/browse`)
3. Ticket IDs like `PROJ-123` will now link to `https://mycompany.atlassian.net/browse/PROJ-123`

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
