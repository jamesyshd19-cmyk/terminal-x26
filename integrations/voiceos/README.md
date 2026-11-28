# OnCue for VoiceOS

Lets VoiceOS control the OnCue audience slide by voice. The adapter (`server.js`) is a small local MCP server with no dependencies; it forwards each tool call to the OnCue server on this Mac.

## Set up

1. Run `node studio/start.mjs` in the repo root on the presenting Mac. The engine listens on 4717 and the Studio companion on 43127. For the native audience alone, `npm start` also serves the engine.
2. In VoiceOS 0.1.43, open **Apps → Custom → Create**, paste **`http://127.0.0.1:4717/mcp`**, and click **Generate**. The app may be listed as **127**. Inspect its details for the endpoint, the current actions and confirmation setting.
3. If your VoiceOS version offers **Install from folder**, you can instead select `integrations/voiceos`. Enable only one OnCue connection. After editing the folder adapter, use **Reload**. For URL mode, restart the local service after updating server code and check the action list in VoiceOS.
4. On the your hosted Studio, click **Connect voice**, allow the pairing popup, keep it open, and choose **Present**. See the [rehearsal steps](../../studio/README.md) for recovery and projector controls.

The presenter controls confirmation in VoiceOS. To verify the complete path, use Agent Mode to show a slide, inspect the projector, then undo.

## Things to say

| Tool | Example |
| --- | --- |
| `show_slide` | "What is marketing?" / "Explain it more simply" / "Give me an example of that, for fourth graders" |
| `format_text` | "Highlight ump" / "Bold 1998" / "Remove the highlight from ump" |
| `spotlight` | "Spotlight the first sentence" / "Next sentence" / "Clear the spotlight" |
| `query_data` | "Compare no-shows for free and paid tickets" / "What about Saturday only?" / "All days again" |
| `quick_stat` | "Show me one sourced statistic about the CN Tower" |
| `undo` | "Undo that" |
| `resume` | "Back to the lesson" |

## Troubleshooting

- **"OnCue is not running. Start it with npm start…"** The adapter could not reach the OnCue server. Run `npm start` in the repo root and try again.
- **Logs.** The adapter writes one line per tool call (tool, status, milliseconds) to stderr. VoiceOS shows it in the integration's log view.
- **Different port.** The adapter posts to `http://127.0.0.1:4717/api/action`. If OnCue runs on another port, set the `ONCUE_PORT` environment variable for the adapter to match.
- **Tools missing or out of date.** Press Reload on the integration's page. The tool list comes from `voiceos.integration.json` in this folder.
