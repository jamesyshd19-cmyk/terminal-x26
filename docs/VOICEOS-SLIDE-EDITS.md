# Editing slides with VoiceOS

`adjust_slide` changes how the slide on screen looks and never its words:

- **Background:** a colour by name or hex code, or a photo found by the same photo search as `add_image`. It belongs to the whole presentation, so later slides keep it. "Default" returns to the style's own background.
- **Text:** aligned left, center or right, for all the text or one part (the title, the body, the points, the example); on a lesson slide the text can also sit at the top, middle or bottom.
- **Pictures already on a lesson slide:** left, right, center, top or bottom, and small, medium or large ("bigger" and "smaller" move one step). Photos pinned left and right by a comparison can be resized but not moved.
- **Arrow:** one arrow drawn over the slide, pointing at an exact word or phrase on it, at the title, or at the picture. Asking again moves it; "remove the arrow" takes it away.
- **Focus:** everything except one exact phrase from the slide is blurred and dimmed. The words have to be on the slide exactly as shown; if they occur more than once in the same text, OnCue asks for more of the phrase. "Unblur it" removes the blur.

Text, picture and focus changes belong to the slide that is showing. One request can change several things, is one step for "Undo that", and changes nothing if any part of it cannot be done. A named overall look ("the dark style") is `set_style`; a specific colour or picture is `adjust_slide`. The adjustments are drawn on the presentation page and on the preview at `/log`; the live reader (`web/reader.html`) does not draw them.
