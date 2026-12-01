# acc-link

Pure, I/O-free port of the WinUI Fragment link layer.

Source of truth (read-only):
`legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Link/*.cs`.

## Modules

| Module | C# origin |
|---|---|
| `crc16` | `Crc16.cs` — CRC-16/CCITT-FALSE, big endian at the end of every frame |
| `fragment` | `FragmentProtocol.cs` — constants, `FragmentType`, `FragmentHeader`, `NackMessage`, `done` |
| `session` | `SessionManager.cs` — TX/RX sessions, message ids, timeouts |
| `transmitter` | `FragmentTransmitter.cs` — fragmentation, NACK rounds, DONE |
| `receiver` | `FragmentReceiver.cs` — CRC/version checks, dedup, reassembly, NACK generation |
| `error` | `LinkError`, replacing the `return false` + `OnLog` pair on the one rejected input |

The wire contract — version `0x01`, 13-byte header, 30-byte payload (configurable 10..=34),
10 KiB message ceiling, 500 ms fragment timeout, 30 s session timeout, 200 ms NACK interval,
10 NACK rounds — is asserted against the C# source in `tests/fragment_frames.rs`.

## Deliberate deviations

The crate has to stay I/O-free and testable without sleeping, so the C# ambient dependencies
become values:

- **No transport.** `IXBeeTransport.SendDataNoWait` calls become frames in the return value:
  `FragmentTransmitter::begin_send` returns a `SendPlan`, `handle_nack` a `NackOutcome`, and
  `FragmentReceiver::process_rf_data` an ordered `Vec<RxEvent>` listing the frames to send and
  the notifications to raise, in the order C# performs them. `acc-xbee` owns the actual sending.
- **No events.** The six `event Action<...>` hooks become `RxEvent` variants. The `OnLog` lines
  nothing subscribed to become `RxEvent::Dropped(DropReason)`, so the diagnostics that WinUI
  discarded are now available.
- **No clock.** `DateTime.UtcNow` becomes a `session::Millis` argument on every call that needs
  it. Only differences matter, so any steady clock works.
- **No timer.** The 500 ms `System.Threading.Timer` becomes
  `SessionManager::cleanup_expired_sessions(now)`, which the caller ticks at
  `session::CLEANUP_INTERVAL_MS` and which *returns* the timeouts that fired instead of invoking
  them. RX sessions are checked before TX, RX ascending by `(source_address, msg_id)` and TX by
  message id; C# iterates an unordered `ConcurrentDictionary` snapshot.
- **No `Task`.** `TaskCompletionSource<bool>` becomes the return of
  `SessionManager::complete_tx_session`: `Some(success)` when a session was removed, `None` when
  it had already finished. That is what makes the C# `finally` block's
  `CompleteTxSession(msgId, false)` harmless after a DONE already succeeded.
- **No sleeps.** `Task.Delay` / `Thread.Sleep` become the `SendPlan::inter_fragment_delay_ms`
  field and the `RETRANSMIT_PAUSE_EVERY` / `RETRANSMIT_PAUSE_MS` constants, for the caller to
  honour. The tier thresholds (10/15/20/30 ms) are unchanged.
- **`TotalFragmentsSent` counts at hand-out, not at send.** C# increments it inside the send
  loop, so a cancelled `SendMessageAsync` counts only what it queued. Here `begin_send` counts
  the whole plan up front. Diagnostic counter only.
- **Two `Array.Copy` crashes become drops.** A `payload_len` running past the end of the frame
  yields `DropReason::PayloadLenOverrun`, and payloads summing past `total_len` make
  `reassemble_message` return `None`; C# throws `ArgumentException` out of the RX path in both
  cases. `FragmentHeader::read_from` likewise returns `None` instead of throwing
  `IndexOutOfRangeException`.
- **RX sessions are keyed by `(source_address, msg_id)`.** C# keys them on `msg_id` alone, but
  every sender numbers its own messages from 1, so two devices fragmenting at once merged into one
  session (A's fragment 0 completed with B's fragment 1, and the DONE went to whoever sent last).
  Each source now gets its own session, NACKs and DONEs go only to that source and list only its
  holes, and one source's timeouts never touch another's. The `SessionManager` RX accessors take
  the source address next to the message id, and `SessionTimeout::RxSessionExpired` carries it.
  The wire format is unchanged. TX sessions stay keyed by the `msg_id` we allocate.
- **The first fragment's header is vetted before a session opens.** C# trusts the wire `u32`
  `total_len` (allocating up to 4 GiB at reassembly) and completes a `frag_cnt == 0` session at
  once with a zero buffer and a DONE. `FragmentReceiver` now drops such a fragment, opening no
  session: `DropReason::ZeroFragmentCount`, `DropReason::MessageTooLarge` (`total_len >
  MAX_MESSAGE_SIZE`, the limit the transmitter already enforces; the firmware's own cap is 4096),
  and `DropReason::InconsistentFragmentGeometry` (`total_len > frag_cnt * 255`, or more fragments
  than bytes for a non-empty message). An empty message is `frag_cnt = 1, total_len = 0` and still
  passes. Later fragments of an open session are matched against its stored values as before. The
  clamp lives here rather than in `acc-xbee`, which forwards RF payloads untouched.
- **A completed message is delivered once.** C#'s `CompleteMessage` removes the RX session and
  nothing remembers the id, so a late duplicate fragment or a replayed full set rebuilt the
  message and delivered it again. `SessionManager` now remembers each completed
  `(source_address, msg_id)` for `COMPLETED_TTL_MS` (= `SESSION_TIMEOUT_MS`, 30 s: as long as
  the sender's TX session can still retransmit it), at most `COMPLETED_CAPACITY` (256) entries,
  oldest evicted first (HashMap + VecDeque, O(1) per fragment). Entries expire on the
  `cleanup_expired_sessions` tick and lazily on lookup; `clear_all_sessions` forgets them. A data
  fragment for a remembered pair, with no live session, is not stored: the receiver answers it
  with `RxEvent::SendDone` alone (no `MessageReceived`) so a sender that missed the first DONE
  stops waiting — the spec defines no DONE retry, and on the sender an extra DONE finds no TX
  session and is ignored. `FragmentReceiver::duplicates_suppressed` counts these. Another
  source's same `msg_id` is unaffected; after the window (or eviction) a reused id is a new
  message. `RxEvent`/`DropReason` are unchanged. Pinned by `tests/completed_dedup.rs` and
  `tests/loopback.rs::duplicates_and_a_replay_of_a_completed_message_deliver_once`.
- **A rebooted sender is forgotten, conservatively.** The protocol has no boot/epoch/hello
  signal, and `next_msg_id` (ACC, and VD through this crate) starts every process at 1, so a
  device that reboots within 30 s would have its first new message taken for a replay. A
  remembered fragment is instead treated as a reboot, and every completion from that source
  forgotten before the fragment is processed normally, only when **all** hold: it is fragment
  0; `msg_id <= REBOOT_LOW_MSG_ID` (4); the source's newest completed id is more than
  `REBOOT_MIN_BACKWARD_JUMP` (16) ahead of it, counted backwards in the 1..=65535 ring (so the
  65535 → 1 wrap is a step of one); and that newest completion is at least
  `REBOOT_MIN_SILENCE_MS` (2 s) old. `FragmentReceiver::reboots_detected` counts these. Replays
  of the newest message, of a message a few ids back, of a low id right after it completed, and
  of just-wrapped ids stay suppressed. Residual risk: a reboot after 17 or fewer messages from
  that source is not detected (its reused ids are still delivered by the fingerprint rule
  below), and a replay of a low id captured within the last 30 s is delivered once if the source
  then sent more than 16 further messages and went quiet for 2 s. Pinned by
  `tests/reboot_restart.rs` and VD's `replay_cross.rs`.
- **A reused id with a different fragment 0 is a new message.** Each completed entry also keeps
  a `Fingerprint`: `total_len`, `frag_cnt` and fragment 0's payload (≤ 255 B; ≤ 34 B at ACC's
  MTU, so 256 entries cost a few KiB). Replays and late duplicates are byte-identical (senders
  only retransmit stored frames, and only on NACK), so a well-formed fragment 0 for a remembered
  `(source_address, msg_id)` that differs in shape or payload is provably another message: that
  one entry is forgotten and the fragment opens a fresh session. This delivers the reused ids of
  a sender that rebooted too early for the reboot rule, and equally after `COMPLETED_CAPACITY`
  evicted its id 1 (its open RX sessions are then not dropped, but a differently shaped fragment
  0 still replaces one). No counter is bumped. Still swallowed until the TTL lapses: a new
  message whose fragment 0 is byte-identical to the remembered one (same content, or a multi-
  fragment message differing only after fragment 0), and any non-zero fragment that arrives
  before its fragment 0 — it cannot be checked, so it is answered with DONE and not stored,
  which means a sender whose fragment 0 was lost sees success. Nothing of the old message is
  ever stored into the new session. The protocol has no boot/session nonce to do better
  (none in acc-protocol or the C# link layer). Pinned by `tests/reused_id_fingerprint.rs` and
  VD's `soak_cross.rs::a_reboot_after_16_or_fewer_messages_still_delivers_the_reused_ids`.
- **Capacity eviction shortens the window but does not deliver twice in practice (bf3).** With
  ~24+ busy sources the 256 entries go before 30 s (24 devices × 1 msg/s ≈ 10.7 s). A late
  copy can only rebuild a message if (a) it is a one-fragment message's frame repeated by the
  radio, or (b) a multi-fragment retransmit the host asked for before completion lands after
  eviction, opens a partial session (it carries only the holes) and the host's NACK for the
  rest is answered. Senders retransmit only on NACK, and firmware/VD drop the TX session
  `DONE_TIMEOUT_MS` (1 s) after their last send, so (b) needs the late copy *and* the NACK round
  trip inside that 1 s. Eviction needs 256 other completions first: at least 688 ms even at the
  115200-baud UART line rate (31-byte minimum RX frame, 2.69 ms), and far longer over the air,
  where each completion is a data unicast plus a DONE unicast. Both paths therefore need radio
  delays near 0.7 s on a host link saturated at line rate. Reboot hiding (old id 1 evicted, so
  the reboot rule does not fire) is covered by the fingerprint rule above: VD's soak now
  passes with 30 post-reboot messages (was 12). No product change; pinned by
  `tests/completed_cap_eviction.rs` (including the live-TX-session case that would redeliver).
- **A stale half-received RX session is abandoned (owner-approved departure from C#).** C#
  fixes a session's `total_len`/`frag_cnt` from the first fragment seen and keeps it for
  `SESSION_TIMEOUT_MS`, so a sender that died mid-transfer and reused that `msg_id` after a
  restart had its new message spliced onto the old fragments (delivered corrupt, DONE sent,
  nothing resent). Now (a) when the reboot rule above fires, every open RX session from that
  source is dropped before the triggering fragment opens its own; and (b) a fragment 0 whose
  `total_len` or `frag_cnt` differs from the open session's replaces that session. A same-shape
  fragment 0 is a retransmit and keeps the collected fragments; non-zero fragments are still
  matched against the stored shape; completed-message dedup runs first and is unchanged. TX
  sessions are untouched. `FragmentReceiver::stale_sessions_dropped` counts both cases.
  Residual: a same-shape new message under a reused id, when no reboot was detected (e.g. a
  reboot after 17 or fewer messages), still merges. Pinned by `tests/stale_rx_session.rs` and
  VD's `soak_cross.rs`.

## C# behaviour reproduced on purpose

- **`DroppedFragments` is dead.** C# declares and resets it but never increments it. The accessor
  is kept so the statistics surface matches.
- **`NACK_INTERVAL_MS` is unused.** Declared in `FragmentProtocol.cs` but never read; the NACK
  cadence comes from `FRAGMENT_TIMEOUT_MS`. Kept for completeness.
- **Fragments are counted before the version check**, so duplicates and foreign-version frames
  both land in `total_fragments_received`.
- **The first fragment fixes `total_len` and `frag_cnt`.** `GetOrCreateRxSession` never revises
  them, so a later non-zero fragment claiming a different count is reassembled against the
  original. (A differing fragment 0 replaces the session — see above.)
- **`(FragmentType)byte` keeps undefined values**, so `FragmentHeader::frame_type` is a raw `u8`
  with `fragment_type()` for the typed view.
- **A short `total_len` leaves a zero tail**, because C# allocates `new byte[TotalLen]` and never
  shrinks it.
- **`frag_cnt == 0` counts as complete** in `SessionManager::is_rx_complete`, since the C#
  `foreach` over an empty bitmap is vacuous. The receiver never opens such a session (see above).
- **The 11th NACK round drops the session** on both sides: C# increments first, then compares
  `> MaxNackRounds`, so exactly 10 rounds are served.
- **A NACK lists at most `MAX_NACK_INDICES` (21) holes, lowest first.** C# put every missing
  index in one NACK; at 22+ the `7 + 2n`-byte frame exceeds DigiMesh-with-encryption `NP = 49`,
  the XBee refuses it, and since NACKs are fire-and-forget the message silently dies. The wire
  format is unchanged — peers just see shorter lists, and the remaining holes are NACKed by the
  next activity-timeout round. Each instalment still counts toward `MAX_NACK_ROUNDS` on both
  sides, so 10 rounds cover up to 210 holes (of at most 342 fragments). `NackMessage::to_bytes`
  writes at most 255 indices instead of wrapping the one-byte count as C# did.

## Known gaps, deferred

- **Pacing, the cleanup tick, and the DONE wait are not driven here.** `acc-xbee` must send the
  plan with its delays, tick `cleanup_expired_sessions`, route `RxEvent`s between the two halves,
  and time out a send after `SESSION_TIMEOUT_MS`. `tests/loopback.rs` shows the wiring.
