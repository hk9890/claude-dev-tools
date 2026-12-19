# Record a feature

The recording shows the user the feature working before they run it. A state that goes away by itself has its own check below, which runs before the recording.

1. **Plan the flow.** Write down the steps that show the feature, and for each step the check that proves it worked: a text that `expect text` must find, or a cell that must change.
2. **Start the recording** on the running session: `<tt> --session <session> record start --idle-time-limit 5 <scratch>/<feature>-<yyyymmdd-hhmm>.mp4`. The limit cuts each pause between your calls to 5 seconds. `<feature>` is a short slug of the feature, `<yyyymmdd-hhmm>` the time now. Print the full path: it is `<video>` below. For a GIF, end the path in `.gif`.
3. **Drive each step**, and run its check after it.
4. **On a failed check**, run `record stop`, delete `<video>`, and do not deliver it: a recording of a flow that failed shows nothing true. Fix the feature and record again, or report the failure.
5. **Stop the recording** with `record stop`. Then `test -s <video>` must pass. Where `record stop` fails with "could not render glyphs", the screen holds a glyph the video cannot draw (see Look in SKILL.md): take the cast it kept, `<video>.tui-test.cast`, as `<video>`, and say why in your report.
6. **Deliver it.** Where the project's docs or the user name a place to keep demos, copy it there. Where `SendUserFile` is in the session's tools, or is a deferred tool (load it with ToolSearch `select:SendUserFile`), send `<video>` with it. In all cases, give the absolute path in your report.

## Check a short state

Run this when SKILL.md sends you here for a state that goes away by itself, before step 2 of the feature recording: a session holds one recording at a time. A cast keeps each write of the app with its time, so it shows a state that `expect text` and an mp4 miss.

1. **Record a cast around the step.** `<step>` is a short slug of the step. Run `<tt> --session <session> record start <scratch>/<step>.cast`, and print the full path: it is `<cast>` below. Drive the step, then `record stop`.
2. **Find the state** in the `"o"` events of `<cast>` after the first one, which is tui-test's redraw of the screen at the start. An app that redraws only the changed cells (Bubble Tea v2) writes part of a text, so search for a part that only that state writes.
3. **Where no event holds it**, report that the app wrote no part of the state to the terminal, with the text you searched for: no terminal, kitty included, showed it. A state shorter than the app's render tick (Bubble Tea: 1/60 s by default) is one cause.
