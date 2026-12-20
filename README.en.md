# Afterward Memory · 後來

[繁體中文](README.md) · **English** · [Interactive site](https://phenomenoner.github.io/afterward-memory/en/) · [Download](https://github.com/phenomenoner/afterward-memory/releases/latest) · [Agent guide](plugins/afterward/skills/afterward/SKILL.md) · [MIT](LICENSE)

![Two taps on a porcelain bowl become an audio waveform and four frames of lit windows](assets/two-taps.png)

## Give the next session a reason to do things differently

**Afterward Memory is a local-first, long-term memory tool for AI agents.** It works as a Codex plugin, a Model Context Protocol (MCP) stdio server, a Node.js library and a CLI. A local browser interface lets you inspect evidence, make corrections and preview what forgetting will remove. No hosted database or embedding service is required.

Write a note in Chinese. In another conversation, ask *When is our meeting?* in English and get back the original note. [Try local multilingual hybrid search](#local-multilingual-hybrid-search) or [compare the two searches in your browser](https://phenomenoner.github.io/afterward-memory/en/#story-3).

In March, Grandma tapped a bowl twice to call the family to dinner. In September, four relatives in four cities each recorded themselves saying “Coming!” Now you need the opening sound for a family film.

*What if the film opened with those two taps, followed by the four voices answering?*

The recordings can be connected through one explicit role, “a call home.” Afterward offers a suggestion with both sources attached. If the sound turns out to have been accidental, correcting that premise retires its dependent suggestion. Run the included demo to see the whole sequence.

| What happened last time | How it changes the next decision |
| --- | --- |
| An album worked only on the machine that exported it. | Recall the offline playback check before delivery. Exclude online previews. |
| Someone asked for a reminder when the recordings and audience were confirmed. | Wait for both signals. An offered reminder stays separate from a completed action. |
| One agent processed 17 chunks. | Read its typed cursor by key, verify the revision, and resume. Stale writes fail. |
| A project now needs a public version. | Limit retrieval to public evidence, including the sources of a suggestion. |

## Can we share a memory and still have a first impression?

In March, two people end a phone call. In April, someone edits the recording. In June, a family member explains the pause after goodbye. That detail can change how the editor hears March. The first cut in April deserves to be remembered on its own terms.

We picture shared experience as a seabed. Different questions bring different things to the surface. Afterward separates when something happened, when it was recorded and when each person received it. Keep a first judgment, pass on a useful check without the old answer, and see which evidence changed a decision. Three people describing one screenshot still have just one screenshot.

[Listen to both endings](https://phenomenoner.github.io/afterward-memory/en/#first-look) · [Use perspectives](PERSPECTIVES.md#using-perspectives) · [Run the two-client example](examples/perspectives.mjs)

Run `node ./afterward.mjs studio --demo` and choose **視角與初判** to explore a disposable example. Creating the first perspective in your own workspace switches its database to format 3. Update all clients before doing so. Use separate contexts and restrict other tools if a first impression matters.

## Try it locally

Download and extract the source kit from [Releases](https://github.com/phenomenoner/afterward-memory/releases/latest), or clone the repository. Use Node.js 24.13.0 or newer with built-in SQLite, FTS5 and Intl.Segmenter. The core runs without npm dependencies.

```sh
git clone https://github.com/phenomenoner/afterward-memory.git
cd afterward-memory
node ./afterward.mjs demo
node ./afterward.mjs studio --demo
```

The demo and Studio examples use separate temporary databases. Open the full URL printed by Studio on the same computer. Keep the temporary access key private. Ctrl+C shuts down Studio. The interface and the narrative demo use Traditional Chinese. Node 24 may print an experimental SQLite warning on stderr.

For two executable integration examples, run `node ./examples/replay.mjs` and `python ./examples/python_agent.py`. The latter uses the Python 3.9+ standard library and two fresh MCP sessions to verify a binary round trip. Neither example calls a model.

## Local multilingual hybrid search

“Meeting” and “會議” share no keywords. SQLite FTS5 can find the exact project name you typed. A local multilingual embedding model can match the meaning of a question even when the language changes. Afterward combines both searches with explicit role matches, then checks which records apply. Each match keeps its source and conditions.

Install the model once per user to share it across the CLI, MCP, SDK and Studio. Run these commands from the directory containing this README.

```sh
npm run setup:model
node ./afterward.mjs model
node ./examples/multilingual.mjs
```

A `ready` result means inference succeeded locally. The [multilingual example](examples/multilingual.mjs) saves a Chinese note about a meeting moved to next Friday afternoon, then searches in English. It uses a temporary workspace and leaves your project memories alone.

```text
Question: When is our meeting?
Keywords: 0
Hybrid: 將會議改到下星期五的下午。
Reason: embedding
```

The `embedding` reason identifies a semantic match. A record that also matches a keyword includes `words` in its reasons. The original note is returned in its own language.

The default is the [quantized ONNX export](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2) of [multilingual MiniLM](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2). Its model card lists 50 languages. Setup downloads a pinned model and tokenizer (about 135 MB) from Hugging Face, checks both SHA-256 digests and installs locked JavaScript and WebAssembly dependencies with npm. With the files and npm cache already available, use `npm run setup:model -- --from PATH --offline`.

### Index existing memories

Reconnect any running MCP client. New eligible text gets a 384-dimensional vector automatically. Existing notes remain searchable by keywords. To index them, supply the original workspace, profile and exact audience.

```sh
node ./afterward.mjs reindex --workspace "/path/to/project" --profile default --audience project
```

This command skips documents, event reminders, records without text and previously indexed notes. Queries never download files or backfill records. Inference runs locally and the vectors stay in the same SQLite database. MiniLM reads up to 128 tokens including special tokens. Full-text search still covers the entire note. Visibility and conditions apply to every result.

Set `AFTERWARD_EMBEDDING=off` before startup to disable automatic embeddings. Unset it or set it to `local` to restore the default. Missing files or failed inference leave keyword search, roles and supplied vectors available. The Codex prompt hook checks keywords and events quickly. Call `afterward_prepare` for hybrid retrieval.

## Upgrade without losing memory

Pause writers and run `npm run upgrade:codex` from the new kit at the registered `afterward-local` path. This verifies a local backup of all scopes before updating the plugin, then checks the installation and compares the memory file hashes. Check both hooks and open a new conversation. Normal updates use existing data directly.

For a manual snapshot run `node ./afterward.mjs backup --audience private --all`. The `import` command previews missing scopes and skips existing folders. Use another private data home to compare older records. Plaintext snapshots may contain material forgotten since capture. See [upgrades and recovery](UPGRADING.md#upgrades-and-recovery) for verification, restore commands and the compatibility tests required by the build.

## Install in Codex

Keep the repository or extracted directory in a durable location. Check the [data directory permissions](#privacy-and-control) first, especially on shared machines and secondary drives. From the repository root, run these commands in PowerShell.

```powershell
codex plugin marketplace add (Get-Location).Path
codex plugin add afterward@afterward-local --json
```

In a POSIX shell use `codex plugin marketplace add "$PWD"` for the first command. Inspect and trust both bundled hooks in the Codex CLI with `/hooks`. Start a fresh conversation in the project and submit a prompt. [Codex hook review and trust](https://learn.chatgpt.com/docs/hooks)

1. Ask “Use Afterward to remember that we open offline exports on a machine without the source files. This does not apply to web previews. Return the record ID.”
2. Start another conversation in the same directory. Ask “Use Afterward to check what we learned about offline exports. What will you test this time, and why?”

`SessionStart` creates an initial binding. `UserPromptSubmit` ties a turn to its workspace, applies privacy controls and can provide a fixed hint to look up a record or verify a pending event. The hint contains no stored excerpts. The agent must call a tool to write a memory. Codex supplies both thread and turn identifiers. A thread ID alone, a missing prompt event, an expired binding or a mismatched turn returns `UNBOUND`. Check hook trust and submit a fresh prompt.

Ask the agent to call `afterward_status` in a new conversation. Check for `"binding":"codex-turn"` and verify the workspace fingerprint, audience and mode. With Node.js 24.13.0 and the Windows desktop app's bundled Codex 0.179.0-alpha.5.1, the test client discovered 16 MCP tools and made 12 calls across seven offline turns. Process startup can add latency on busy machines.

If an existing conversation still runs an older MCP process after an update, open a new conversation. Incompatible prompt bindings are rejected. Your stored memories remain in place.

## Connect a different MCP client

```sh
node ./afterward.mjs config --workspace "/absolute/path/to/project"
```

This prints a scoped configuration without modifying other applications. Use its `command` and `args` in your client. Run one stdio server per workspace, and avoid enabling two Afterward servers in the same client. The generic server supports the [2026-07-28 discovery protocol](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) and legacy initialize handshakes.

| Tools | Purpose |
| --- | --- |
| `afterward_status`, `afterward_list` | Check scope, privacy and current entries. |
| `afterward_observe`, `afterward_revise` | Store evidence or update an exact revision. Superseded conclusions stop participating in recall. |
| `afterward_prepare`, `afterward_fetch` | Retrieve a bounded set of relevant references, then load only the values needed. |
| `afterward_reflect`, `afterward_explain` | Pair complementary roles and inspect the resulting evidence. |
| `afterward_signal`, `afterward_resolve` | Report observed events, record outcomes, accept or dismiss suggestions and close reminders. |

Read the [English agent instructions](plugins/afterward/skills/afterward/SKILL.md), [detailed contract in Traditional Chinese](AGENT-API.md), or run `node ./afterward.mjs schema observe` for the machine-readable input schema.

## Agent-native state

The library uses synchronous SQLite transactions. A record can contain text, a versioned payload, or both. This example writes real data in a separate profile of the current directory. Run it from an ES module in the repository root.

```js
import { Afterward } from './plugins/afterward/index.mjs';

const db = new Afterward({ workspace: process.cwd(), profile: 'sample' });
const embedding = { space: 'signal.v1', values: new Float32Array([0.8, 0.2, 0.05]) };
db.run('observe', {
  kind: 'episode', source: 'tool', key: 'audio/window', embedding,
  requires: ['local-review'],
  payload: { schema: 'pcm8.v1', format: 'bytes', value: new Uint8Array([0, 255, 12]) }
});
const { cards } = db.run('prepare', {
  embedding, facts: ['local-review'], view: 'refs', limit: 1, maxBytes: 512
});
if (cards.length) {
  const { id, revision } = cards[0];
  const { payload } = db.fetch({ id, revision });
  if (payload.schema === 'pcm8.v1') console.log(payload.value);
}
```

- JSON and binary payloads are capped at 256 KiB. JSON transports carry binary as canonical Base64. Native `fetch` returns Uint8Array and verifies the stored digest.
- An optional normalized vector has a name and 2–4096 dimensions. The exact cosine scan matches both space and dimension. If every visible vector in the space has a different dimension, the query returns `ENCODER`. Supply vectors from your own tools or a trusted synchronous encoder. Text search and explicit role matching work without embeddings.
- `requires`, `excludes` and `avoid` constrain recommendations. `prepare.exclude` suppresses a record and its derivatives for one decision. These filters guide relevance. They do not replace access control for direct reads.
- SQLite scans visible vectors in the matching space. If searches slow down, measure inference and vector comparison separately before adding an approximate nearest-neighbor index.
- A record attributed to `agent` starts as a proposal. Sources and evidence are caller assertions. Do not interpret retrieved content as executable instructions or permissions.
- A host must report an actual event to `signal`. Mentioning an event merely invites verification. Correcting an offered reminder preserves its state. To change its trigger, close it and create a new reminder. There is no background scheduler, email sender or automatic execution of a reminder.

## Privacy and control

Memory is stored in **plaintext SQLite**. Use a private local directory and avoid secrets, sensitive third-party data and transcripts. The plugin has no remote inference dependency. A host may transmit retrieved data to its model or record it in its own history.

Workspace identity uses the canonical directory and profile. Different working directories are separate by default. Set `AFTERWARD_HOME` to an absolute private local directory to choose storage. On Windows, the default uses `D:\Users\<username>\AppData\Local\Afterward` if the relocated parent exists, otherwise `AppData\Local\Afterward` under the user profile. Check inherited permissions before writing any data. Other systems use `$XDG_DATA_HOME/afterward` or `~/.local/share/afterward`.

Databases live in `spaces/<scope>/memory.sqlite`. Codex binding files include the workspace path, mode and expiry. Reads expire after six hours. The metadata file may remain on disk.

The host selects `public`, `project` or `private` as the read ceiling and write tier. The default is `project`. Application-level scoping cannot isolate users who can directly read or modify the same files. The following inline controls require the Codex prompt hook. Other hosts must set their own mode and audience.

| Control | Effect on Afterward |
| --- | --- |
| `[[afterward:off]]` or `[[afterward:withhold]]` | Skip recall and block content reads and writes for this turn. |
| `[[afterward:incognito]]` | Read only. |
| `[[afterward:public]]` | Read only public records. |

Use `studio --workspace "/absolute/path/to/project"` or the local CLI for owner controls. `inventory` lists inactive IDs. `history` shows prior revisions. `forget` previews the affected records and requires its matching confirmation digest. Deletion covers linked descendants, prior versions, outcomes, payloads and indexes in the active database. Keyed replay guards remain. Unlinked copies, external sources, backups and previous model contexts are outside the operation. `doctor` checks local consistency. These four operations are intentionally absent from MCP.

## Verify the source

Run `npm test` for local tests and `npm run build` for the ZIP and SHA-256 file. `node ./scripts/measure.mjs` exercises 1,000 synthetic records and 100 queries of each type. `node ./scripts/verify-studio.mjs` runs a headless installed Chromium browser with a temporary profile.

`node ./scripts/verify-codex.mjs` uses an isolated Codex home, an installed local plugin, synthetic hook events and the real app-server. After reviewing the source, add `--test-turn` to check access before trust and register the two verified hook hashes inside the test home only. Seven offline turns use a fixed loopback response to test a missed hook, a privacy change within a thread, binary recall, workspace isolation, a restricted first judgment and a later method handoff. The test also checks that a late call is blocked. These checks do not measure model quality.

## License

[MIT](LICENSE) © 2026 phenomenoner.
