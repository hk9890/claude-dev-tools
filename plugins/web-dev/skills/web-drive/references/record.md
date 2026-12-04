# Record a feature

The video shows the user the feature working before they open the page. Record in the browser you drive the app in: the headless one, or your tab in the user's Chrome.

1. **Plan the flow.** Write down the steps that show the feature, and for each step the check that proves it worked: a text or element the page must show, and no new console error.
2. **Start the recording.** `<feature>` is a short slug of the feature, `<yyyymmdd-hhmm>` the time now. Print the full path of the file: it is `<video>` in the steps below.
   - **Headless** — on a fixed frame, with a callout on each action:

     ```bash
     cd <scratch> && playwright-cli -s=<session> resize 1280 720
     cd <scratch> && playwright-cli -s=<session> video-start <scratch>/<feature>-<yyyymmdd-hhmm>.webm --size=1280x720 --cursor
     cd <scratch> && playwright-cli -s=<session> video-show-actions
     ```

   - **The user's Chrome** — `screencast_start` with your tab's `pageId` and `filePath` `<scratch>/<feature>-<yyyymmdd-hhmm>.mp4`. The frame is the size of the user's window: `resize_page` would resize their window.
3. **Drive each step.** Headless, run `video-chapter "<step>"` before a step. After each step, run its check: `find` and `console error` headless, `take_snapshot` and `list_console_messages` in the user's Chrome.
4. **On a failed check**, stop the recording, delete `<video>`, and do not deliver it: a video of a flow that failed shows nothing true. Fix the feature and record again, or report the failure.
5. **Stop the recording** with `video-stop` headless, or `screencast_stop` in the user's Chrome. Then `test -s <video>` must pass. Where the file is empty or missing:
   - Headless, playwright-cli has no video build: read `<base directory for this skill>/../../references/troubleshooting.md` and follow it. Record again after the install; where the user declines it, deliver no video and report why.
   - In the user's Chrome, Chrome may paint no frames for a tab in the background: report it and deliver no video. Offer the user a new recording with your tab in front, and bring it to the front only when they agree.
6. **Deliver the video.** Where the project's docs or the user name a place to keep demos, copy it there. Where `SendUserFile` is in the session's tools, or is a deferred tool (load it with ToolSearch `select:SendUserFile`), send `<video>` with it. In all cases, give the absolute path in your report.
