# GDocs HumanTyper

[![Greasy Fork](https://img.shields.io/greasyfork/v/570746)](https://greasyfork.org/en/scripts/570746-gdocs-humantyper)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Simulate realistic human-like typing in Google Docs with natural rhythm, typos, corrections, revisions, and thinking pauses.

## Features

- Warmup → peak → fatigue speed curve
- Think-burst rhythm & micro-breaks
- Typos with delayed correction & Ctrl+Z undo
- Back revisions, inline edits, synonym phrase rewrites ([Datamuse API](https://www.datamuse.com/api/))
- Hesitation deletes & scroll re-reading
- Three profiles: Average / Fast / Slow with advanced tuning

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/)
2. Install the script from [Greasy Fork](https://greasyfork.org/en/scripts/570746-gdocs-humantyper)
3. Open a Google Docs document — click the **"Type"** button at the bottom-left

## Background Tab Throttling

Chrome throttles `setTimeout` to **1000ms** in background tabs. To fix this, add the following flag to your Chrome shortcut Target:

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --disable-background-timer-throttling
```

> **Note:** Windows Search / Start Menu ignores shortcut arguments. You must launch Chrome from the modified shortcut directly.

## License

MIT
