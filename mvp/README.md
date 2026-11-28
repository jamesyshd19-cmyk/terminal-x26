# OnCue local MVP

From the repository root, run `node mvp/server.mjs` with a current Node.js runtime (tested with Node 26). Keep that process running. Open [Presenter](http://127.0.0.1:43126/) and put [Audience](http://127.0.0.1:43126/audience) on the projector. Both windows use the same Mac. Reloading a page restores the active frame; restarting the service starts a new in-memory session.

## Try a slide

Use the presenter’s labelled manual form for a rehearsal. For VoiceOS, install the `mvp/voiceos` directory via **Settings → Agent Mode → Integrations → Install from folder**. Review the requested localhost network permission and enable the integration. VoiceOS starts the separate stdio adapter using its bundled Bun. The three tools use the local service. Neither a Google account nor a developer API key is needed for this audience view. [VoiceOS install guide](https://docs.voiceos.com/integrations/distribution)

Activate Agent Mode and request a short explanation and a specific example for an audience and a topic of your choice. The agent supplies the content through `show_slide`; the server validates lengths and publishes the frame. Ask to highlight an exact phrase or bold a word, then undo. Ambiguous matches need a numbered occurrence. Check the actual confirmation, visible frame and timing on the demo Mac. Direct protocol calls and typed rehearsals exercise different input paths from microphone speech.

Run the state tests with `node --test mvp/session.test.mjs`. The API exposes the current snapshot at `/api/state` and full revision events at `/events`. The source marker identifies the manual or adapter route; it does not establish that a person spoke. The slice covers one in-memory talk with new frames, exact-text formatting and undo. Data queries, lesson bookmarks and editing a native Google Slides deck are future work.

For the full editor and the presenting computer setup, use the [Studio runbook](../studio/README.md). The Studio launcher starts or reuses the seven-tool engine on 4717 and serves its editor on 43127.
