# ADR 0008 — The bundle identifier stays `io.github.luisfe-mt.weg`

Status: proposed, to be confirmed by LuisFe · 29 Dec 2026

## Context

Tauri's `identifier` (in `src-tauri/tauri.conf.json`) names the folder that holds the learner's data: `%APPDATA%\io.github.luisfe-mt.weg`. The same text is the service name under which API keys are stored in the Windows Credential Manager (`src-tauri/src/keys.rs`). ARCHITECTURE section 11 asks to settle it before the first public build.

## Decision

Keep `io.github.luisfe-mt.weg`.

## Why

- Changing it moves the data folder. A learner who already uses Weg (at least LuisFe) would see an empty app, with the cards, progress and key still on disk under the old name.
- It follows the reverse-domain form for a project hosted on GitHub, and needs no domain, account or money.

## Alternatives rejected

- **A domain of its own** (for example `app.weg.…`). A domain costs money every year, and an identifier under a domain that lapses points at someone else.
- **A shorter name without an owner** (`weg`). Another program could use the same folder.

## Consequences

- If the GitHub user or repository is ever renamed, the identifier stays as it is: it is a name, not an address.
- Changing it after the first public build needs code that moves the data folder and the stored key, and its own decision.
