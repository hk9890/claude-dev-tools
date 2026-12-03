# Sign in

Decide which browser the app gets, by the sign-in it needs.

1. **Try the app.** In the headless browser, `goto <url>`. Where the page shows the app and no sign-in form, it needs no sign-in: go on headless.
2. **Sign in by yourself.** Where the project's docs or the user name a credential in an environment variable, such as a token the app accepts in a header, check that it is set with `test -n "$<VAR>" && echo set`. Then send it on every request to the app's origin, with the header the docs name:

   ```bash
   playwright-cli -s=<session> route "<origin>/**" --header="Authorization: Bearer $<VAR>"
   ```

   - Run this call without `cd <scratch> &&`: it writes no file, and a worktree-isolated session refuses a `cd … &&` call that expands a variable.
   - Keep the value of the credential out of every file and every output: `run-code` has no `process.env`, so a credential reaches the page only through this route. While the route holds it, read the requests with `requests`, the list: `request <index>`, `request-headers` and `route-list` print the header.
   - `<origin>` is the app's own origin, or the API origin the docs name, so the credential goes to no other host.

   Then `goto <url>` again. Where the app shows, go on headless.
3. **Use the user's Chrome.** Where the app still asks for a sign-in, or needs the user's own account, close your headless browser with `close` and read `<base directory for this skill>/references/user-chrome.md` and follow it: the user's Chrome holds their sign-in.
