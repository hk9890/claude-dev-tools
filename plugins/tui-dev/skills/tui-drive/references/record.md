# Record a feature

The recording shows the user the feature working before they run it.

1. **Plan the flow.** Write down the steps that show the feature, and for each step the check that proves it worked: a text that `expect text` must find, or a cell that must change.
2. **Start the recording** on the running session: `<tt> --session <session> record start <scratch>/<feature>-<yyyymmdd-hhmm>.mp4`. `<feature>` is a short slug of the feature, `<yyyymmdd-hhmm>` the time now. Print the full path: it is `<video>` below. For a GIF, end the path in `.gif`.
3. **Drive each step**, and run its check after it.
4. **On a failed check**, run `record stop`, delete `<video>`, and do not deliver it: a recording of a flow that failed shows nothing true. Fix the feature and record again, or report the failure.
5. **Stop the recording** with `record stop`. Then `test -s <video>` must pass.
6. **Deliver it.** Where the project's docs or the user name a place to keep demos, copy it there. Where `SendUserFile` is in the session's tools, or is a deferred tool (load it with ToolSearch `select:SendUserFile`), send `<video>` with it. In all cases, give the absolute path in your report.
