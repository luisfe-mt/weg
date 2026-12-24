# ADR 0002 — Offline speech: sherpa-onnx to listen, Windows to speak

Status: accepted · 14 Nov 2026 · speech output changed 24 Dec 2026 (#33) and implemented; the rest not yet implemented

## Context

Shadowing, timed retell and Talk need voice activity detection, German speech-to-text and German text-to-speech. Local TTS and the transcript must work offline, recordings must stay on the laptop (P7), and the installer may contain neither Python nor heavy models.

## Decision

Speak German with the voice built into Windows (`Windows.Media.SpeechSynthesis`), called from the Rust core. Only Microsoft's own installed German voices are used, because they run on the laptop; if there is none, the app explains how to add one, and every block works without audio. The voice sits behind the `Speech` port, so another can replace it.

Use sherpa-onnx (Apache-2.0) from the Rust core for VAD and ASR. Models are downloaded on first use into the app's data folder, with a checksum, and are never part of the installer. Online, Groq Whisper is the faster and more accurate transcriber and goes through the AI gateway; sherpa-onnx is the offline path and the fallback.

## Why

Speech output, changed from a German Piper voice through sherpa-onnx:

- Piper voices need text turned into sounds first. The usual tool, espeak-ng, is GPL, which hard rule 2 does not allow; sherpa-onnx 2.x dropped it for that job.
- The German voice tried instead (CSS10, a sherpa-onnx download) has training data whose terms are not fully known.
- The Windows voice needs no licence exception, no model download and no new network destination.

Listening (VAD and ASR):

- One native library covers both jobs, with Tauri 2 example apps to start from.
- Runs on CPU on a student laptop; no Python, no GPU.
- Permissive licence for the code. Each model and voice has its own licence and is checked separately.

## Alternatives rejected

- **whisper.cpp plus a separate TTS engine.** Two native integrations instead of one.
- **Piper with espeak-ng, or Piper with our own pronunciation list.** The first is GPL; the second is much more work.
- **The CSS10 voice.** Not fully known training data, and nobody has judged how it sounds.
- **Cloud speech only.** Breaks offline use and sends every recording off the laptop.
- **XTTS-v2.** Non-commercial licence; excluded by hard rule 2.
- **Web Speech API in the WebView.** Not reliably available in WebView2 and sends audio to a vendor the learner did not choose.

## Consequences

- The learner needs German speech installed in Windows. A computer without it hears nothing until they add it.
- The voice depends on the Windows version and nobody has judged it for learners yet. A person has to listen.
- Voices from other makers are left out, even ones that do run on the laptop: Windows does not say where a voice runs.
- Every voice and ASR model needs an entry in the licence allow-list before it can be offered for download. Some Piper voices are trained on data with non-commercial terms; only voices whose model card states a permissive licence qualify.
- Pronunciation scoring is not part of this: it comes from Azure Pronunciation Assessment with the learner's own key, and is shown as hints about sounds, never as numbers per sound.
- Risk: the native library adds to installer size and must load on a clean machine without admin rights. This is unverified until the first speech ticket, which must test it on a clean Windows 11 install.
