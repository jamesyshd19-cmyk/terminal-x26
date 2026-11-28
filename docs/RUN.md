# Run OnCue

This is the build in `server/`, `shared/`, `web/`, `integrations/voiceos/` and `fixtures/`. The first three-tool slice lives in `mvp/` and has its own README.

## Start

Needs Node 20 or newer. There is nothing to install.

```
npm start
```

- The presentation: http://127.0.0.1:4717/ — open it in Google Chrome and press Start (the page goes full screen), then speak to it as described under "Speaking to OnCue". There are no on-screen controls after that.
- A private, read-only log of what was heard and done (for troubleshooting): http://127.0.0.1:4717/log

Run the tests with `npm test`.

## Where the words, photos and numbers come from

- **Slide wording** is written by VoiceOS's own agent and passed in with each `show_slide` cue. It costs no API usage. In hands-free listening there is no VoiceOS, so `ONCUE_LIVE_MODEL` writes it. A typed cue has no VoiceOS behind it, so it gets a plain offline template unless `ONCUE_AI_TEXT=on`.
- **New media research** uses OpenAI Responses with `model: "gpt-6.2-sol"` and `service_tier: "ultrafast"`. With a key configured the server makes one attempt at that tier. If the API refuses the request, it reports a failure without trying a slower tier. The server keeps successful queries for up to ten minutes and shares concurrent equivalent lookups. Bundled photos, supplied graph values and supplied diagram steps skip the model call.
- **Photos** are downloaded and validated on the presenting Mac before being displayed. Without an OpenAI key the existing Wikipedia-only mode is available. Network search and image transfer can still take seconds.
- **Diagrams** use `show_diagram`. Give two to six steps for immediate local drawing, or ask a question for Sol to look up the process and draw it with its cited source. For an existing published illustration, ask for an image of the diagram instead.
- **Quick statistics** (`quick_stat`) come from OpenAI web search. A figure is shown only with the page it came from; a figure whose source cannot be confirmed is refused.
- **Attendance charts** use `fixtures/attendance.csv`. Custom line and bar charts take supplied labels and values, with an optional source or disclaimer. OnCue labels illustrative data on the slide. Researching a chart from the web requires an OpenAI key and a cited source.

Copy `.env.example` to `.env` and set `OPENAI_API_KEY`. `.env` is git-ignored; never commit it.

## Hands-free in the hosted Studio

In Chrome, open Studio, allow its microphone, and enable voice editing in the paired localhost popup. The **Listening** indicator and **Mute mic** control are available in the editor and in **Present**. A finalized phrase is sent without a keypress. If Chrome requests a user gesture, choose **Enable mic**. For the exact setup and same-tab refresh option, see the [Studio rehearsal guide](../studio/README.md).

## Speaking to OnCue

Open http://127.0.0.1:4717/ in Google Chrome with VoiceOS running and the OnCue app enabled in it (see "Voice through VoiceOS" below). **Hold Control + Option, speak, and let go.** VoiceOS listens, works out what you meant, writes any slide wording and calls OnCue. For this route the page does not listen and OnCue makes no AI call to understand you. The OnCue app tells VoiceOS's agent that the presenter can only see the slide: every request has to end in a change to the slide, and it must not answer in speech or text. Each tool result except `control_deck`'s repeats that instruction.

A small dot in the bottom-left corner shows what is happening: **green** when it is ready and not being talked to, **red** while it is listening (Control + Option held, or hands-free listening on), **blue** from the moment you let go until the result arrives. (The page sees the keys only while its window has focus.)

**Hands-free:** double-tap the **right Option key** and the page itself listens through Chrome's microphone. Every time you finish a sentence it is sent to OnCue, which works out what you meant and updates the slide (the `/api/hear` route, `ONCUE_LIVE_MODEL`), and it keeps listening. Press right Option once when you are done; the sentence you were in the middle of is still delivered. The dot is red while it listens and blue while it works. If Chrome has blocked the microphone, the start panel comes back with a note: allow the microphone in the address bar and double-tap right Option again. A hold of (left) Control + Option is still a single request to VoiceOS.

Why a different key: VoiceOS reacts to every tap of its own shortcut. With its "Hands-Free Agent → Double tap" switch on, a double-tap starts a recording of up to 20 minutes that is submitted whole on the next press; with it off, each quick tap opens VoiceOS's text box and takes the keyboard away from the browser. VoiceOS ignores right-hand modifier keys, so right Option is safe. Keep that VoiceOS switch off.

VoiceOS's notch: "Hide top notch" hides it only while idle. During a request VoiceOS always draws its recording and reply at the top of whichever display the mouse pointer is on, and there is no setting to stop that. To keep it off the audience's screen, use the projector as an extended (not mirrored) display, put the OnCue window full screen on it, and leave the pointer on the laptop's own screen. The double-tap route never involves VoiceOS, so nothing of VoiceOS appears for it.

While OnCue looks something up, the title of a slide that is on its way appears at once and the content pops in when it is ready; a figure or photos joining the current slide simply appear. No placeholder is drawn. The dot stays blue until the result arrives. A new slide that replaces another slide builds up in order: the title first, then the text, then the points, example, figure or diagram, and the photos last. The first slide after the page loads, and a slide whose title was already showing during a look-up, appear without that stagger.

Photos, quick statistics and diagram drawing still use the OpenAI key (`gpt-6.2-sol`, ultrafast tier). A diagram VoiceOS drafts is redrawn by that model before it is shown.

## What hands-free listening responds to

The double-tap route on the presentation page (`POST /api/hear`) and the Studio editor's hands-free mode (`POST /api/studio/hear`) send each finished sentence to the same router, `server/live.js`. You mostly do not give commands; OnCue follows what you are saying:

- a question, or moving to a new subject ("and looking at this text here on how hamburgers beat cheeseburgers", "moving on to pricing") puts up a slide on it;
- points you make while staying on that subject ("and the big thing is that it is simpler") are pulled onto the slide as short lines, up to four;
- an idea with a shape (steps in order, a loop, one thing with several parts, two things compared, events in time, levels) is drawn as a diagram;
- "if you look at the numbers on …" adds a sourced figure to the slide that is showing;
- "just picture a …" or "here is what that looks like" adds photos (up to three);
- singling out words on the slide highlights them; "scratch that" undoes; "back to what we were saying" returns from a chart.
- "can we switch this to a dark style", "make it look more elegant", "try a different look" changes the style of the whole presentation. The six styles are Paper (the default), Midnight, Bold, Editorial, Fresh and Sunset; "scratch that" switches back.
- "change the background to blue", "move the text into the center", "blur out everything except people who need it" change how the slide on screen looks (`adjust_slide`). This is the one case where you do give a command.
- Ordinary talking, stories and remarks to the room change nothing.

Speech is turned into text by Chrome's speech recognition (which uses Google's service), and each finished sentence is sent to the local server. One call to `ONCUE_LIVE_MODEL` (default `gpt-6-luna`) decides what the sentence means and writes any new slide, so hands-free needs the API key. Without a key only plain commands such as "undo" or "highlight customers" act. Sentences are handled one at a time, in order; a sentence that arrives while three are still waiting is skipped and logged as such. The log at `/log` lists every sentence heard and what was done with it.

## Voice through VoiceOS

1. Start OnCue with `npm start`.
2. Connect VoiceOS one of two ways:
   - **By URL (works on VoiceOS 0.1.43, which shows no "Install from folder"):** Apps → Custom → Create, paste `http://127.0.0.1:4717/mcp`, press Generate. VoiceOS reports the discovered actions and lists the app under My Apps as "127". OnCue must be running first, and must be running whenever you present.
   - **By folder (if your VoiceOS build offers it):** Install from folder → choose `integrations/voiceos`, and press Reload on the integration's page after any change to that folder.

Install only one OnCue integration at a time. `mvp/voiceos` and `integrations/voiceos` both define `show_slide`, `format_text` and `undo`.

Things to say:

| Say | Tool |
| --- | --- |
| "So what is the actual point of an MCP?" / "What is marketing, for fourth graders?" | `show_slide` |
| "Add images on both sides" / "Change the title to AMD and NVIDIA" | `edit_current_slide` |
| "And the big thing is that it is simpler" / "It also costs less to make" | `add_point` (a short line joins the current slide, up to four) |
| "Highlight customers" / "Bold 1998" / "Clear the highlight from customers" | `format_text` |
| "Spotlight the first sentence" / "One sentence down" / "Clear the spotlight" | `spotlight` |
| "Change the background to blue" / "Make the background a picture of mountains" | `adjust_slide` (the background stays for the whole presentation) |
| "Move the text to the center" / "Center the title" | `adjust_slide` |
| "Move the image to the center and make it bigger" / "Make the picture smaller and put it on the left" | `adjust_slide` |
| "Blur everything except 'people who need it'" / "Unblur it" | `adjust_slide` |
| "Add an arrow pointing at discover" / "Draw an arrow to the picture" / "Remove the arrow" | `adjust_slide` |
| "Put it back" | `adjust_slide` (removes every adjustment on this slide and the background) |
| "Switch to the dark style" / "Make it look more elegant" / "Try a different style" | `set_style` |
| "Compare no-shows for free and paid tickets" / "What about Saturday only?" | `query_data` |
| "Make a line chart titled Bee population demo. Use 10 for 2021, 14 for 2022, 11 for 2023 and 17 for 2024. This is illustrative data." | `show_chart` |
| "Make a flow diagram with these steps: collect, sort, recycle" / "Marketing has four parts: product, price, place and promotion" / "Renting versus buying" | `show_diagram` (flow, cycle, hub, versus, timeline, pyramid or Venn) |
| "Add a picture of a lemonade stand" / "Add three images" | `add_image` |
| "How tall is the CN Tower?" / "Add a statistic on teen screen time" | `quick_stat` (joins the current lesson slide) |
| "Undo that" | `undo` |
| "Back to the lesson" | `resume` |
| "Delete slides 3 and 4" (edits the paired Studio deck) | `control_deck` |

That is all 15 tools, the `TOOLS` list in `shared/contract.js`: `show_slide`, `edit_current_slide`, `format_text`, `spotlight`, `query_data`, `show_chart`, `show_diagram`, `set_style`, `adjust_slide`, `add_point`, `add_image`, `quick_stat`, `undo`, `resume` and `control_deck`. The URL endpoint and the manifest in `integrations/voiceos` offer the same 15. After updating OnCue, restart it and check the action list in VoiceOS; if `adjust_slide` is missing, press Reload on the integration (folder) or connect the app at `http://127.0.0.1:4717/mcp` again (URL).

`adjust_slide` changes how the slide on screen looks and never its words:

- **Background:** a colour by name or hex code, or a photo found by the same photo search as `add_image`. It belongs to the whole presentation, so later slides keep it. "Default" returns to the style's own background.
- **Text:** aligned left, center or right, for all the text or one part (the title, the body, the points, the example); on a lesson slide the text can also sit at the top, middle or bottom.
- **Pictures already on a lesson slide:** left, right, center, top or bottom, and small, medium or large ("bigger" and "smaller" move one step). Photos pinned left and right by a comparison can be resized but not moved.
- **Arrow:** one arrow drawn over the slide, pointing at an exact word or phrase on it, at the title, or at the picture. Asking again moves it; "remove the arrow" takes it away.
- **Focus:** everything except one exact phrase from the slide is blurred and dimmed. The words have to be on the slide exactly as shown; if they occur more than once in the same text, OnCue asks for more of the phrase. "Unblur it" removes the blur.

Text, picture and focus changes belong to the slide that is showing. One request can change several things, is one step for "Undo that", and changes nothing if any part of it cannot be done. A named overall look ("the dark style") is `set_style`; a specific colour or picture is `adjust_slide`. The adjustments are drawn on the presentation page and on the preview at `/log`; the live reader (`web/reader.html`) does not draw them.

The typed cue box on the log page (`/log`) is logged as typed, not voice. By default it uses pattern routing only (`routeOffline` in `server/router.js`): commands such as "Highlight customers" and "Undo that", the attendance questions, and supplied chart values or diagram steps act, and any other sentence is sent as a `show_slide` request: a topic gets a plain template slide, and an edit command goes through the check described below. With an OpenAI key and `ONCUE_AI_TEXT=on` a model picks the tool.

## Changing the slide instead of making a new one

A request to change the slide sometimes reaches OnCue as a `show_slide` call, from VoiceOS, hands-free listening or the typed cue box. The server checks every `show_slide` request first (`shared/edit-intent.js`): a command about the background, where the text or a picture sits, a picture's size, or blurring ("change the background to white", "move the text to the center") is applied to the slide on screen through `adjust_slide`. A request for an arrow that says what to point at ("add an arrow pointing at discover") draws it; "make an arrow" alone asks what it should point at. A command it recognises but cannot carry out ("change the font") is declined and the slide stays as it is. OnCue never makes a slide titled with the command, and a real topic that only mentions such a word ("why is the sky blue", "the background of the French Revolution") still gets its slide.

## Working with `mvp/`

The server also listens on port 43126 and accepts the `mvp/` contract, so the adapter in `mvp/voiceos` can drive it unchanged. Only one process can hold that port: stop `node mvp/server.mjs` first. Set `ONCUE_COMPAT=off` to skip the second port.

## What has been tested

Automated tests cover text ranges, the attendance answer key, the session rules, the slide writer's failure paths, the cue router, the HTTP API and the MCP adapter over stdio, colour names, the slide adjustments (`adjust_slide`) and the check that keeps an edit command from becoming a slide. Both adapters have been run under VoiceOS's bundled Bun with a synthetic MCP client. A real spoken cue through VoiceOS is a separate test and is recorded on issue #2 when done.
