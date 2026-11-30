# OnCue

OnCue is the Terminal X26 team’s voice-driven presentation web app. A presenter can start a lesson, add a point as they speak, put two pictures side by side, or answer an audience question with a chart. The presenting computer runs a local slide engine. A projector shows the current slide, while a separate reader lets someone inspect the same numbers at their own pace.

For example, ask **“Compare no-shows for free and paid tickets.”** The bundled attendance data produces a 30% no-show rate for free tickets and 10% for paid tickets. Ask **“Same chart, Saturday only”** and the free-ticket rate becomes 40%. A reader can open that 40% to see the 40 no-shows and 100 registrations behind it. This is a useful first rehearsal because the expected result is known and the calculation needs no API key.

[Quick start](#quick-start) · [Five live-reader features](#aryans-five-live-reader-features) · [Rehearsal script](#a-short-rehearsal)

## Contributors

- [Aryan](https://github.com/AryanIshani) built the live reader and chart tools and wrote the [bee presentation rehearsal](qa/bee-presentation.md).
- [Zain](https://github.com/zainmakim0-dot) built the VoiceOS integration and session engine and wrote the [VoiceOS slide editing reference](docs/VOICEOS-SLIDE-EDITS.md).

## Quick start

Use **Node.js 20 or later** on the computer that will present. The application has no third-party npm runtime dependencies. Keep a new checkout separate from any teammate’s unpublished work.

```sh
node --version
node studio/start.mjs
```

Keep that terminal open. The launcher starts or reuses the slide engine on port **4717** and serves the local Studio editor and pairing window on **43127**. For a native-audience-only run, use `npm start` from the project root instead. In either case, the addresses below refer to the computer where the server is running.

| Page | Address | Use it for |
| --- | --- | --- |
| Native audience | [Open presentation](http://127.0.0.1:4717/) | Project the slide driven by the engine and VoiceOS. |
| Live reader | [Open reader](http://127.0.0.1:4717/web/reader.html) | Follow the native slide, enlarge text, and inspect chart values and calculations. |
| Local Studio | [Open editor](http://127.0.0.1:43127/studio/) | Build a deck, arrange objects, and present it from a browser tab. |
| Self-hosted Studio | Your deployment URL | Configure its exact HTTPS origin in the companion and pair it on the presenting Mac. |
| Engine log | [Open local log](http://127.0.0.1:4717/log) | Check which cue the engine received and what it did. Keep this tab on the presenter’s screen. |

**First check:** open the native audience and the reader side by side. When the engine publishes a slide, both should show its headline. A deck saved in Studio is a separate browser workspace. If you want the audience to see your manually arranged Studio objects, project the Studio tab and click **Present** there.

For a self-hosted editor, set `hostedOrigin` in `studio/voice.mjs` to your exact HTTPS origin before deploying. Use the same setting in `studio/qa/check-pairing.cjs` for browser QA. Local Studio works with the defaults.

## Connect speech on the presenting Mac

### VoiceOS with the native audience

1. Start the engine. In VoiceOS choose **Apps → Custom → Create**, enter `http://127.0.0.1:4717/mcp`, and click **Generate**. The saved localhost app may appear as **127**. Open its details to check the URL and discovered actions.
2. Open the native audience, click **Start**, then use your VoiceOS Agent Mode shortcut. On the team’s Mac this was **Control + Option**: hold it, speak, then release. VoiceOS sends the selected tool and its arguments to OnCue.
3. Ask for a new slide on an unfamiliar topic. Check that the new headline appears on the screen you plan to share. The status dot can reflect a keypress; the visible slide tells you whether the action reached the audience.

For a VoiceOS version that offers **Install from folder**, the [folder integration](integrations/voiceos/README.md) supplies the adapter and manifest. Enable one OnCue integration at a time. The older adapter under `mvp/` exposes overlapping tool names.

The native audience can also listen without VoiceOS. In Chrome, double-tap the **right Option** key and the page sends each finished sentence to the engine until you press right Option once more. Beyond plain commands such as “undo”, this path needs `OPENAI_API_KEY`. [Run OnCue](docs/RUN.md) describes both ways of speaking and lists every tool with example sentences.

### Hands-free speech in Studio

Open Studio in Chrome and allow microphone access. In the hosted editor choose **Connect voice**, confirm the Studio origin in the local popup, select **Allow connection**, then **Allow voice editing**. Leave the popup open. In local Studio, **Connect voice** offers the editing permission directly.

When Studio shows **Listening**, speak and pause. If Chrome requires a gesture, choose **Enable mic**. Try **“Change the title to AMD and NVIDIA.”** Click **Present** and try another title edit on the selected slide. The arrows hold your slide selection while edits to that slide continue to appear. **Follow voice** resumes switching to new live slides. **Mute mic** stops capture, and hidden tabs pause listening.

This path uses the browser’s speech service. OnCue forwards finished text through the local companion. If you want a refresh to resume editing, enable the same-tab resume option in the pairing popup. Closing the popup or explicitly disconnecting requires a new pairing. [Studio setup and rehearsal guide](studio/README.md)

## Aryan’s five live-reader features

Open the **live reader** on the presenting computer to use them. Its controls affect the reader tab; the presenter can keep talking while a reader explores the data.

| Feature | What it does | Try it |
| --- | --- | --- |
| **1. Explain a number** | Expand a value in an attendance chart to see its source and slide revision. A rate also shows its numerator and denominator. | On the Saturday comparison, expand **Free → 40%**. It shows **40 of 100 registrations**. |
| **2. Pin a baseline** | Keep an earlier attendance result and compare the matching group after a filter changes. Percentage rates use percentage-point differences. | Pin **Free = 30%** for all days, then filter to Saturday. The reader shows **+10 percentage points** alongside 40%. |
| **3. Explore a what-if** | For a no-show or check-in rate, enter extra registrations and how many of those people check in. The result is labelled hypothetical. | Start with Saturday’s free tickets. Add **10 registrations** and **3 check-ins**. Seven additional no-shows would give **47/110 = 42.7%**. The observed result stays at 40%. |
| **4. Choose a more legible view** | Select **100%, 150% or 200%** text and toggle **High contrast**. Reading preferences are saved in that browser. | Enlarge the reader to 200% while leaving the projector at its original size. |
| **5. Read charts as tables** | Attendance and supplied line/bar charts expose labelled rows and values. A live announcement identifies the updated slide; readers can inspect exact values without estimating bar heights. | Open the attendance comparison and read the **Free** and **Paid** rows, or inspect each label/value pair in a supplied series. |

The reader follows the **native engine’s** slide stream. Pinning a baseline does not pause the room’s slide, and a what-if does not write new registrations into the dataset. The [sample CSV](fixtures/attendance.csv) and [reader calculation tests](test/reader-data.test.js) make these examples reproducible.

## A short rehearsal

| Say or do this | Look for this on screen |
| --- | --- |
| “Show a slide explaining echoes to a beginner science class, with one example.” | A headline, short explanation and concrete example. |
| “Highlight echoes.” Then “Undo that.” | The intended occurrence is marked, and undo removes the change. If the phrase is ambiguous, specify the occurrence. |
| “Show a slide with a regular cheeseburger on the left and a McDonald’s Quarter Pounder on the right.” | Two distinct credited photos in the named positions. Both photos are bundled for an offline rehearsal. |
| On a selected burger comparison, say “Add images on both sides.” | The current slide is edited in place. Check that the slide count stays the same. |
| “Compare no-shows for free and paid tickets.” Then “Same chart, Saturday only.” | Free changes from **30% to 40%**; paid stays at **10%**. Use the reader to explain the difference. |
| “Make a flow diagram with these steps: collect, sort, recycle.” | Three ordered steps. Providing the steps lets OnCue draw the diagram locally. |

For a Studio deck rehearsal, add enough disposable slides, then say **“Delete slides 3 and 4”** and **“Undo the last Studio edit.”** Both numbers refer to the order before deletion; one Studio undo restores both slides. Use a throwaway deck for rehearsal. Export a deck you want to keep before testing import or deletion.

## Data, research and configuration

**No environment variable is required to start the app or run the automated tests.** Supplied slide text, the attendance fixture, supplied chart values, supplied diagram steps and bundled photos all have local paths. Without a provider key, Studio can handle recognised commands; open-ended interpretation and web research have different requirements.

For optional OpenAI-backed work, obtain a key through the team’s private channel and configure `OPENAI_API_KEY` only on the presenting server. The [empty environment template](.env.example) shows the optional setting. Existing nonempty shell variables take precedence over a local `.env`. Keep populated env files, credentials, deck exports and session logs out of commits and handoffs.

- **Charts:** the attendance example calculates from local registrations and check-ins. For another series, supply numeric values, labels, units and any source or disclaimer. Label illustrative data when rehearsing with made-up values.
- **Research:** a new keyed photo, graph or process-diagram lookup uses Sol 6.2 on the ultrafast tier. Cached repeats and supplied content can appear quickly. A first web lookup still depends on credits, model access and the source website. An explicit original-image request uses a separate image-generation provider.
- **Persistence:** the native talk and its undo history live in the engine process. Studio saves decks per browser profile and origin. Use Studio’s JSON export/import to move a deck between a hosted editor, a local editor and a teammate’s computer.

## Code and tests

The engine, slide state, voice routing and media handling are in [server](server/). The common tool contracts are in [shared](shared/), the projected slide and reader in [web](web/), and the editable deck and local companion in [studio](studio/). The [folder adapter](integrations/voiceos/) is the alternative to connecting by MCP URL.

Run the full automated suite from the repository root:

```sh
npm test
node --test studio/*.test.mjs mvp/session.test.mjs
```

See the [native setup guide](docs/RUN.md) and [Studio instructions](studio/README.md) for rehearsal details. The bundled photos and font have their own [photo credits](fixtures/photos/README.md) and [font notice](web/fonts/LICENSE-NOTE.txt).
