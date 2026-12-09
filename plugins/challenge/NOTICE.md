# Third-party notices

The following files in this plugin are derived from
[mattpocock/skills](https://github.com/mattpocock/skills), used under the MIT license:

- `skills/grill/SKILL.md` — adapted from the `grilling` skill, first at
  [v1.1.0](https://github.com/mattpocock/skills/releases/tag/v1.1.0), then reworked against
  [v1.2.0](https://github.com/mattpocock/skills/releases/tag/v1.2.0): the design tree, the
  rounds and the frontier, and the split between facts and decisions all trace there. The
  prose shape for complex questions grows from upstream's chat-prose question template, and the
  rule that "yes" accepts the recommendation comes from
  [v1.3.2](https://github.com/mattpocock/skills/releases/tag/v1.3.2). The done criterion's
  condition that every fact is checked comes from commit
  [`1fffdf0`](https://github.com/mattpocock/skills/commit/1fffdf0). The cold
  reader, the split between simple and complex questions, the `AskUserQuestion` format for
  simple ones, and the rule that a request for more is not an answer are locally authored
- `skills/what-do-you-mean/SKILL.md` — adapted from the `wait-what` skill at
  [v1.2.0](https://github.com/mattpocock/skills/releases/tag/v1.2.0): the re-pitch prompt and
  the description trace there. The word limit, the naming rule, and the hand-off to
  `html-visualization` are locally authored, as is
  `skills/what-do-you-mean/references/html-explanation.md`

## MIT License (mattpocock/skills)

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
