# Keeping speech and board in sync

Notes for anyone building a voice conversation on top of Pencilwright.

In a live presentation, the voice announced the next highlighted component while the screen still showed
the previous one. The board itself was fine: once the command was sent and confirmed, the highlight
changed. The gap was between the conversation and the action on screen.

## The rule

1. Send the drawing command with `wait: true`.
2. Wait for the answer to say the screen finished showing it.
3. Only then talk about what is highlighted.

If the confirmation does not arrive, or no screen is connected, say that the highlight is pending. The
highlight stays until the next step.

An end-to-end test should check the order: request to advance, browser confirmation, start of speech.
