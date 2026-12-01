# Distributed Hardware Compute C | Google AI Studio

> Exported from https://aistudio.google.com/prompts/1nhbEcIi_W3Ci7D3_qZqsI-z-w-r8oM8g on 2026-12-01 14:38 · AI Studio · 4 messages

## Assistant

**Reviewing Requirements Details**

I'm currently reviewing the new requirements, focusing on the three portal tier support levels. Understanding the specifications for Searchable PDFs, Internet Archive/Omeka Dublin Core CSV, and Static Viewer integration is crucial for the plan.

**Prioritizing New Features**

I'm now prioritizing the new features. PII flagging as a toggle seems sensible for the Host setup. The "keep-awake" mechanism via the notification API or a full-screen media element is critical for mobile. For the Host display UX, I'm thinking of showing the QR code, a live dashboard, and a volunteer leaderboard. Google Drive and OneDrive integration are next steps, as is multi-destination mirroring.

**Clarifying Awake Mechanism**

I've been examining ways to keep mobile screens awake and have hit a critical correction. It seems using the Notification API for mobile pages is a dead end. Instead, I'm now focusing on two promising techniques: the Screen Wake Lock API and, as a backup, an active &lt;video> getUserMedia stream. The former offers native support with zero prompts.

**Refining Fallback Mechanism**

I've refined the fallback "keep-awake" mechanism, and now believe a silent, invisible video loop addresses most phone scenarios, providing a clean solution for most mobile devices. A key element is an honest hardware warning, as no web API can override mobile OS behavior. Volunteers will be instructed to leave the tab open on the stand, with the Screen Wake Lock API handling screen dimming.

**Optimizing Collection Workflow**

I'm now revising the workflow for collection metadata. Instead of rigid upfront choices, I'm thinking of a more flexible Host Setup. It now involves asking only for Collection Metadata along with the PII Flagging toggle. Export options, including Internet Archive/Omeka CSV, are generated on-demand at export. This improves UX by avoiding lock-in, offering more choices when needed.

**Evaluating Leaderboard Design**

I'm now zeroing in on the volunteer leaderboard. The idea of the QR code and live dashboard is very well received. However, I need to prevent the leaderboard from incentivizing low-quality scans. Instead of just "Pages Scanned," I plan to track "Verified/Accepted Pages" or "Pages Saved + Sharpness Avg." This gamifies the process while enforcing quality. I'm also beginning to consider the technical hurdles of the next phases, specifically the browser-only OAuth reality for Google Drive/OneDrive.

**Addressing Cloud Uploads**

I'm now focusing on cloud integration. OAuth2 Client IDs, redirect URIs, and app registration are needed for services like Google Drive and OneDrive. I'm investigating the best approach, considering the limitations of browser-only OAuth and potential bandwidth bottlenecks from a cellular hotspot. To avoid overwhelming uploads, I plan to suggest syncing after scans, or direct users to use local Desktop Sync folders, which bypasses the OAuth process altogether.

**Analyzing Storage Strategy**

I'm now analyzing the storage strategy. I'm focusing on the trade-off between OS desktop sync folders and OAuth APIs, recognizing the wisdom of avoiding unnecessary complexity. It's becoming clear that mirroring writes to two local directory handles, like an internal SSD and an external USB drive, is a simple, readily achievable solution, which also helps to solve Phase 3.

**Defining Phased Architecture**

I'm now formulating a phased architecture plan, starting with Phase 1A to ensure alignment and scope clarity. I'm focusing on the Host setup, which includes the setup bar, live scanner leaderboard, and live gallery, essential for immediate testing on hardware. The integration of collection metadata, PII toggling, and primary save folder (with a possible secondary backup drive for future phases) is also under review.

**Defining Phase 1B Scope**

I'm now diving into Phase 1B, focusing on the Host/Worker setup. I've broken it down to consider the in-browser OCR queue, using Transformers.js or Tesseract.js. There's potential for WebGPU or WASM worker threads running on the Host tab. I'm also considering an optional "Extra Laptop Worker URL" for plugged-in laptops to join as OCR compute nodes. Phase 1B also involves the PII review queue (if enabled at setup) to highlight flagged docs. Finally, I'll be implementing on-demand export buttons to avoid lock-in. These will support multi-page PDFs, Heritage CSV (Dublin Core for Internet Archive / Omeka), and open data AI formats.

**Planning Phase 2 Implementation**

I'm now outlining Phase 2, the cloud storage push, considering decoupled OAuth uploads to prevent bottlenecks during live scanning. I'm focusing on "drive.file" scopes and pre-signed URLs, keeping in mind that local sync folder setups offer a simpler cloud backup path. Phase 3, multi-target redundancy, will involve mirroring writes to multiple storage adapters, like internal and external drives, with independent retry queues per target.

---

## Assistant

**Considering Input Method**

I'm currently focused on how volunteers will interact with the system, specifically emphasizing minimal typing. My current thought is that document IDs and names should be auto-generated by the host machine to eliminate volunteer input. The ideal interaction would be drag-and-drop combined with simple page flipping functionality, perhaps with a "new document" button to start.

**Refining Interaction Flow**

I'm now zeroing in on the user experience. Typing on a phone in a scanning setup is terrible, so I'm pushing for a "scan and tap" approach. Volunteers should scan a QR code, mount the phone, tap "Start," and then simply place documents, flip pages, and tap a "Next Document" button. The Host can auto-assign volunteer or device names. A 1-tap default name on the phone keeps onboarding super easy! Doc IDs will be sequentially auto-minted by the Host.

**Analyzing Document IDs**

I'm now determining how document IDs will work. I've decided they should be auto-generated. I'm considering if they should be unique per station or globally. I'm also now thinking that the ID should trigger when the first image frame is received from the phone, or when the volunteer hits a big "Next Document" button on the screen. The big button solves the UX edge case if the volunteer forgets to click "New Document" between physical documents. I'm also planning to incorporate "Split Doc Here" / "Merge" buttons for any post-scan corrections on the Host review UI.

**Simplifying Worker Onboarding**

I'm now focusing on how laptops will join the workflow. My thought is to use a simple manual entry code provided by the host. A unified landing page on a web app with clear "Host a Session" and "Join as Worker Laptop" buttons, along with a QR code for phones, seems like the cleanest UX. I'm also considering a 6-character room code to keep it short and easy for volunteers to enter. The goal is to make onboarding as smooth as possible.

**Refining Peer Connection**

I'm now zeroing in on peer connection. The plan is for phones to scan a QR code opening a URL like scan.html?host=sb-482910, eliminating any typing. Laptops will go to a web app, click "Join as Worker," and enter a 6-digit code (e.g., 482910). This connects them via PeerJS, pulling OCR/tagging jobs. To prevent ID collisions, a longer 6-character code is favored, with auto-retry on boot if needed. I'm also considering an optional PIN or host approval for added security.

**Evaluating ID Generation**

I'm now focusing on document ID generation, especially in the face of potential Wi-Fi hiccups. I'm now thinking the phone should generate a local session/doc UUID (or a simple counter) which it sends with the image frames. The host can then assign the globally unique doc ID once the frames are received, avoiding race conditions. This keeps the worker experience smooth. I'm also planning to use a short, easy-to-type, alphanumeric code (excluding confusing characters) next to the QR code.

**Implementing ID Mapping**

I've refined the ID process to map scanner/local index pairs to canonical archival IDs at the host. The host assigns global IDs upon the first frame, ensuring a clean and immediate process. This eliminates phone typing and network delays, even with temporary Wi-Fi drops, and the phone gets an update with the human-readable ID. I'm also considering token storage for seamless reconnects after device interruptions.

**Optimizing Laptop Workflow**

I'm now focusing on Worker Laptops, specifically their interaction with privacy and data transfer. Images will flow directly between the Host and Worker Laptop via PeerJS (STUN-only), keeping everything local. The key is bandwidth and memory: worker laptops will handle lower-resolution images for OCR, sending back only lightweight JSON responses with text, suggested titles, potential PII flags, and bounding boxes. I'm also planning a job lease timeout to handle worker disconnections.

**Prioritizing Button Simplicity**

I'm solidifying the design by focusing on keeping the "New Document" workflow straightforward. Voice control is out; it's unreliable in a noisy environment. The plan is a giant "New Document" button for the phone, complemented by a host-side "Split Document Here" option. No code yet, just refining the 'scan and tap' process for maximum user-friendliness.

**Confirming Project Scope**

I'm now clarifying the project's mechanics and scope before coding Phase 1A. Specifically, I'm confirming zero-typing phone identity and document minting, the giant "New Document" button with Host split/merge safety, and the unified entry with a six-character code for workers, so I can minimize onboarding friction. I need to know if the PM prefers a spec or immediate coding.

---

## Assistant

**Refining Leaderboard Naming**

I'm currently focused on the user's request. Specifically, I'm working through the two final UX refinements. The first involves how a volunteer leader enters a leaderboard name, and the second involves exploring the option to skip naming altogether. I'm exploring the nuances of each, and how they contribute to a smooth user experience.

**Exploring Session Summary Design**

I'm now diving into the design of the post-session summary screen. I'm focusing on the "End Session" button placement and making it distinct from the "New Document" button to avoid accidental taps. I'm also planning the content: pages scanned, docs completed, and options for social sharing or future session sign-up. The goal is to make it a clean, re-engaging experience.

**Defining Agent Guidelines**

I'm now writing the AGENTS.md file, the core developer guidelines for the project. I'm prioritizing clarity, practicality, and adhering to YAGNI principles. I am explicitly outlining the zero-TURN privacy invariant and browser constraints. Furthermore, I'm noting the logging conventions to use, and all testing steps. I'm focusing on the master dev doc, not application code.

**Prioritizing Session Safeguards**

I'm now focusing on session integrity. The priority is to prevent accidental session termination through the inclusion of a confirmation dialog. I also need to ensure that any IndexedDB uploads are completed before displaying the "All Saved! Safe to Close" badge.

**Prioritizing Social Sharing**

I'm now integrating navigator.share() for a one-tap social share feature into Phase 1A/1B. It will include the text "I just digitized 142 historical pages with ScanBlitz!" and a host-configured next session/sign-up link. I'm deferring user accounts, persistent tokens, and OAuth integrations from v1.

**Defining Technical Phase 1B**

I'm currently working on Phase 1B's technical components. I'm focusing on the integration of key libraries: JS, PeerJS, and qrcode-generator for networking, and Transformers.js along with Tesseract.js for OCR. I'm also planning the system architecture, wire protocol specifications, and phone capture engine details, as well as canonical data schemas. I'm also focused on host storage and concurrency.

**Defining Development Checklist**

I'm now outlining a clear development checklist to ensure a structured approach. I'm prioritizing observability, establishing a logging standard with specific prefixes and a debug drawer. This will aid in monitoring. I'm also preparing a task list with clear phase breakdowns: 1A, 1B, 2, and 3, along with a verification checklist for each phase. Finally, I'm integrating the AGENTS.md file, prioritizing its easy integration into the project repository.

**Refining Code Formatting**

I'm now focused on the formatting and clarity of the master document, especially the AGENTS.md section. To ensure clean copy-pasting, I'm wrapping the section in a markdown fenced block. I'm also double-checking consistency across all sections, specifically the host code, peer ID convention, chunk size, output files, and the keep-awake logic, and phone layout.

---

## Assistant

Here is the complete Master Dev Doc in Markdown, incorporating your volunteer onboarding, "End Session" re-engagement flow, and our architectural decisions. You can drop this straight into a repo as MASTER_SPEC.md and extract the AGENTS.md block at the bottom into its own file.

(One deliberate YAGNI guardrail baked into the spec below: for the "End Session" re-engagement screen, v1 keeps it to a real-time personal impact card + native mobile Web Share + an optional Host-configured "Next Event / Sign-up URL"—explicitly deferring user accounts or token ledgers until you validate real volunteer retention.)

---

# ScanBlitz — Master Development Document

**Version:** 1.0 (Planning Baseline)
**Date:** 2026-12-01
**Stack:** Zero-Build Static Web App (HTML/JS/WebRTC via PeerJS, File System Access API, Browser WebGPU/WASM)

---

## 1. Product Requirements Document (PRD)

### 1.1 Problem & Vision

Small archives, courthouses, historical societies, and community groups sit on rooms full of bound books, deeds, and fragile records that cannot pass through sheet-fed scanners. Commercial digitization equipment costs tens of thousands of dollars, while volunteer "scan-a-thons" stall on app installs, login onboarding, manual photo tapping, and unusable folders of raw JPEGs.

**ScanBlitz** turns any room of volunteer smartphones + one plugged-in Host laptop into an instant, privacy-preserving digitization pipeline:

### 1.2 User Personas

### 1.3 Core User Flows

#### Flow A: Host Session Setup & Live Dashboard

#### Flow B: Volunteer Phone Onboarding, Capture & End Session

#### Flow C: Extra Compute Laptop Worker

### 1.4 Functional Requirements

### 1.5 Hard Constraints & Non-Goals

---

## 2. Implementation Guide

### 2.1 File Layout (Deployment Repo)

Zero build step, zero bundler, zero backend required:

```
/
├── index.html          # Unified entry: Landing selector -> Host Mode OR Worker Laptop Mode
├── scan.html           # Mobile capture terminal (QR target)
├── MASTER_SPEC.md      # This document
└── AGENTS.md           # Agent/contributor engineering rules
```

(External CDN dependencies: peerjs@1 for WebRTC signaling/DataChannels, qrcode-generator@1 for SVG QR rendering; Phase 1B adds @xenova/transformers or tesseract.js + pdf-lib dynamically).

### 2.2 Network Topology & PeerJS Configuration

### 2.3 Wire Protocol (PeerJS DataChannel)

All large binaries must be chunked at **32 * 1024 bytes (32KB)** using ArrayBuffer slices (avoiding Safari/Chrome WebRTC SCTP message-size drops) with backpressure checks (while (conn.dataChannel?.bufferedAmount > 262144) await sleep(20)).

**Phone ``` ↔\leftrightarrow↔ ``` Host Messages:**

**Worker Laptop ``` ↔\leftrightarrow↔ ``` Host Messages (Phase 1B):**

### 2.4 Phone Capture Pipeline (scan.html)

### 2.5 Host Disk Storage & Concurrency (index.html)

### 2.6 Canonical Data Schemas

**archive.jsonl (1 JSON object per captured page):**

```
{
  "pageId": "m3x9k2-ab12",
  "docId": "Box01-Doc-0001",
  "seq": 1,
  "relativePath": "images/Box01-Doc-0001/p0001_m3x9k2-ab12.jpg",
  "stationId": "st-1",
  "volunteerName": "Swift-Owl-04",
  "bytes": 1482040,
  "capturedAt": "2026-12-01T20:15:02.411Z",
  "savedAt": "2026-12-01T20:15:03.102Z",
  "status": "accepted",
  "collection": { "title": "County Probate 1924", "source": "Travis Courthouse", "rights": "CC0-1.0" },
  "ocrStatus": "pending",
  "ocrText": "",
  "piiFlags": [],
  "reviewCleared": true
}
```

(If piiEnabled is on and piiFlags.length > 0, reviewCleared defaults to false, blocking public export until cleared by Organizer).

**Export Mappings (Phase 1B):**

### 2.7 OCR Worker Pool & Lease Timeout (Phase 1B)

### 2.8 Observability & Logging Contract

Every log uses the uniform prefix [SCANBLITZ][MODULE] ([HOST], [SCAN], [PEER], [GATE], [IDB], [FS], [OCR]) mirrored to both console and an in-UI collapsible **Debug Log Drawer** with a 1-click **Copy Logs** button (essential for diagnosing mobile Safari issues without USB remote debugging).

---

## 3. Development Task List

### Phase 1A: Ingestion, Zero-Typing UX & Leaderboard (MVP Validation)

### Phase 1B: OCR Workers, PII Gate & Multi-Portal Exports

### Phase 2: Direct Cloud Push Adapters

### Phase 3: Multi-Target Storage Redundancy

---

## 4. AGENTS.md

```
# AGENTS.md — ScanBlitz Engineering Guidelines

## Project Identity
ScanBlitz is a zero-build, zero-backend, privacy-first web application for volunteer group digitization. Phones capture documents hands-free and stream them peer-to-peer to a Chrome/Edge Desktop Host via STUN-only WebRTC (`PeerJS`), writing directly to local disk via the File System Access API.

## Architectural Non-Negotiables
1. **Zero TURN Relays (Privacy Invariant):** NEVER configure `turn:` servers in PeerJS `iceServers`. Use STUN-only (`stun:stun.l.google.com:19302`). Document scans must never traverse third-party media relays.
2. **Zero Build Step (YAGNI):** Keep the codebase pure static HTML/CSS/ES6+ JS (`index.html`, `scan.html`) with CDN libraries unless a build pipeline is explicitly approved. Prefer concise, single-line helpers over abstractions.
3. **Full File Output Rule:** When modifying any code file during development, always output the complete replacement file—never partial diffs or snippets—so testing/deployment stays drag-and-drop simple.
4. **Never Drop Captured Pages:** `scan.html` MUST persist every capture to `IndexedDB` before attempting network transmission and MUST NOT delete it until the Host sends an explicit `ack` confirming disk write.

## Browser & WebRTC Gotchas (Do Not Regress)
* **WebRTC Chunking:** Always convert `Blob` -> `ArrayBuffer` and send in `<= 32KB` slices with `conn.dataChannel.bufferedAmount` backpressure throttling. Large single-message sends fail unpredictably on iOS Safari.
* **Secure Context Required:** `getUserMedia` and `showDirectoryPicker` fail silently or throw outside `https://` / `localhost`. Never test camera features over plain `http://192.168.x.x`.
* **iOS `<video>` Attributes:** Always keep `autoplay playsinline muted` on preview `<video>` tags.
* **Wake Lock:** Always use `navigator.wakeLock.request('screen')` + `visibilitychange` listener—never rely on the Notifications API to keep devices awake.
* **File System Write Mutex:** Always chain Host manifest writes (`archive.jsonl`, `archive-data.js`, `viewer.html`) through a serialized Promise mutex to avoid `InvalidStateError` during concurrent phone uploads.
* **Embedded HTML Escaping:** When generating `viewer.html` from inside `index.html` JS template strings, always escape closing script tags as `\x3C/script>` (never raw `</script>`).

## Logging & Debugging Standard
* Prefix all logs with `[SCANBLITZ][<MODULE>]` (e.g., `[SCANBLITZ][HOST]`, `[SCANBLITZ][SCAN]`, `[SCANBLITZ][GATE]`, `[SCANBLITZ][IDB]`).
* Every critical state transition (Peer connect/disconnect, ICE/Peer error types, gate thresholds crossed, chunk upload start/ACK/NACK, IDB queue depth, file system write errors) MUST log to both `console` and the on-screen **Debug Log Drawer** (mobile testing has no attached DevTools).

## Testing Protocol
* Serve static root over real HTTPS (`npx serve . -l 8080` + `npx cloudflared tunnel --url http://localhost:8080`, or static HTTPS host).
* Test Host strictly in Chrome or Edge Desktop; verify `viewer.html` opens directly via `file://` without CORS errors.
* Test Scanner on both iOS Safari and Android Chrome; verify "End Session" flushes all pending `IndexedDB` items before displaying completion stats.
```

---

When you're ready to shift out of planning and start building **Phase 1A** against this spec, let me know and I'll generate the full index.html and scan.html files matching every requirement above.
