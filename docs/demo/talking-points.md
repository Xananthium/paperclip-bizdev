# Monday Demo — Talking Points (Init Esports CRM)

URL: https://crm.digitaldisconnections.com (basic-auth gate, then auto-login as JC).
Everything below is TRUE of the running system — no claims beyond what it does.

## The 60-second story
"This is the sales engine behind the Init Esports Midwest territory. It **finds** schools on its
own from public league data, **researches** each one (crawls the site, extracts evidence and
contacts), **scores** them with a fully explainable model, **drafts** REACH-style outreach that a
human must approve, and — because the contract makes the CRM the system of record — it runs the
**registration → protected-account → deal → 20% commission** chain end to end."

## Screen-by-screen
- **Dashboard** — 145 schools discovered autonomously; 50 qualified; live activity is the actual
  worker log. Pipeline $142,500; commission this month $5,000 (real computation, not a mock).
- **Leads → open one (e.g. Coastal Bend)** — the score breakdown is the wow moment: every point
  has a reason (Esports program +7.4, Grant/tech funding +11.1…), plus what data is missing.
  "No black box — a rep can defend every number."
- **Approvals** — 48 drafts waiting. Big red banner = the send kill-switch. **Nothing sends
  without human sign-off, and sending is intentionally disabled in this environment.**
- **Accounts (Registrations)** — the contract's attribution engine live: Triton pending Init's
  5-business-day review (countdown visible), Kettering + Fisher protected through 2028 (the
  24-month window).
- **Deals → Kutztown** — $100k program rollout; $25k collected → $5,000 commission = exactly the
  contract's 20% of Collected Revenue. Collections are recorded per payment.

## If asked…
- **"Why are email numbers small?"** — "Outbound is gated off in this environment on purpose; the
  approvals queue shows the volume ready to go the moment a mailbox is connected."
- **"Is the AI writing these emails?"** — "Drafting today is deterministic — evidence + templates,
  which is why it's audit-safe. An LLM drafting layer (REACH prompt) is designed and slotted, off
  by default." (The Settings → AI page stores a key; the drafting hookup is roadmap.)
- **"What about events/tournaments?"** — "That's the next motion: event-driven signals (a school
  announcing a championship date is a buying trigger that decays through the event date) and
  championship participation as a commissionable bundle line. The scoring codes are already
  reserved in the engine."
- **"Where does the data come from?"** — "Public sources: the federal IPEDS directory plus the
  collegiate sim-racing league rosters. The system is honest about coverage — sources that cap or
  under-report are labeled as floors, never inflated."

## Don'ts
- Don't click "Ask agents to review" if the agent board (:3100) isn't running.
- Don't toggle Settings → Discovery mid-demo (it enqueues real work; crawls can take minutes).
- Don't promise sends, sequences, or AI drafting as current features — approvals + evidence +
  attribution + commission are the shipped story.

## Ops before walking in
- Mac: sleep is disabled (`pmset disablesleep 1`) — leave it plugged in. Revert after Monday:
  `sudo pmset -a disablesleep 0`.
- Stack self-heals via launchd (`com.paperclip.crm.{db,web,worker,tunnel}`); if anything looks
  dead: `launchctl kickstart -k gui/501/com.paperclip.crm.web` (same for others).
- Backups: branch `revenue-os-wip` on github.com/mal057/paperclip-bizdev + DB dump/tarball in
  `~/Backups/paperclip-demo-20260724/` and iCloud Drive → Backups.
