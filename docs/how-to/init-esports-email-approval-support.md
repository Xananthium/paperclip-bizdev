# Support playbook: Init Esports email approval (internal)

Internal counterpart to `init-esports-email-approval.md` (the client one-pager). Use this when
JC or the Init Esports admin replies with questions or gets stuck. Written 2026-08-11.

**State when this was written:** one-pager + cover email handed to Mal for JC to forward.
Waiting on Init Esports' Microsoft 365 admin to grant consent. Contact address on the one-pager
is jamal@digitaldisconnections.com or jc@digitaldisconnections.com.

**Cast:**
- **JC** — the CRM user; mailbox `JC.GR@initesports.com` (Microsoft 365 resold through GoDaddy;
  webmail at email.initesports.com; Proofpoint MX).
- **The admin** — whoever holds the GoDaddy *account owner* login for initesports.com. On
  GoDaddy-resold 365 that login controls the Email & Office dashboard and maps to the Microsoft
  tenant admin.
- **Our app** — "Init CRM Email", client ID `eb52d352-a24d-4f6e-b098-77774025b460`, registered in
  Mal's Default Directory, multi-tenant, delegated Mail.Read / Mail.Send / User.Read /
  offline_access, redirect `https://crm.digitaldisconnections.com/api/oauth/microsoft/callback`,
  secret expires 8/2/2028. Unverified publisher (expected — see scenario 5).

**The finish line:** JC clicks **Connect Microsoft 365 / Outlook** (Settings → Email) in the CRM,
signs in on Microsoft's page, gets NO "Need admin approval" screen, and the connection shows
green. We cannot see inside their tenant — a successful JC connect IS the verification that
consent landed.

---

## Scenario 1 — "Who is our admin?" / "We don't have a Microsoft login"

Almost certain for GoDaddy-resold 365: they never see Microsoft directly, everything is behind
GoDaddy.

Tell them:
1. Sign in at **godaddy.com** with the login that PAYS for the email (the account owner — not
   the webmail login at email.initesports.com).
2. Go to **My Products → Email & Office → Manage All** (the "Email & Office dashboard").
3. If they can see the list of email users there, they ARE the admin for our purposes.

If nobody knows the owner login: GoDaddy support (phone) can recover it — script for them:
*"We need access to our GoDaddy account owner login / the admin for our Microsoft 365 email."*

Note: GoDaddy-resold tenants sometimes hide the raw Microsoft admin center. If the consent link
in Scenario 2 works, they never need the Microsoft admin center at all.

## Scenario 2 — Admin is ready: walk the consent link

The link (also in the one-pager):

```
https://login.microsoftonline.com/common/adminconsent?client_id=eb52d352-a24d-4f6e-b098-77774025b460&redirect_uri=https://crm.digitaldisconnections.com/api/oauth/microsoft/callback
```

What they'll see, in order:
1. Microsoft sign-in — they sign in with the ADMIN account (if they sign in as a non-admin,
   Microsoft says so — see AADSTS errors below).
2. A permissions list for "Init CRM Email": read/send mail as signed-in user, sign-in/profile,
   maintain access. Plus an "unverified" warning — expected.
3. They click **Accept**.
4. Browser lands on our callback URL. **The page they land on may show an error or look broken —
   THAT IS FINE.** The admin-consent redirect is not a user login (no auth code), so our callback
   has nothing to complete. Consent was recorded by Microsoft at step 3, not by our page.
   Tell them: "Whatever that last page says, you're done — JC can connect now."

Then immediately have JC do the finish-line connect (top of this doc) while everyone's attention
is on it.

## Scenario 3 — JC already clicked Connect and hit "Need admin approval"

Two sub-paths:
- The screen has a **"Request approval"** box → JC submits it; the admin then approves under
  Microsoft Entra / M365 admin center → **Enterprise applications → Admin consent requests**.
  On a GoDaddy tenant the admin may not know how to reach that console — if so, skip it and just
  use the Scenario 2 link, which achieves the same thing without the console.
- No request box (consent workflow disabled — common) → use the Scenario 2 link.

After consent is granted JC retries Connect; the approval screen should be gone.

## Scenario 4 — AADSTS error codes on the consent link

| Code on the error page | Meaning | Fix |
|---|---|---|
| AADSTS90094 / "approval required" | Signed in as a non-admin | Sign in with the actual admin account (Scenario 1) |
| AADSTS700016 "application not found" | Client ID typo'd / truncated in the URL | Re-send the exact link; watch for email clients breaking the URL across lines |
| AADSTS50011 "redirect URI mismatch" | redirect_uri in the URL was altered | Same fix — resend exact link |
| AADSTS65002 / consent blocked by policy | Tenant policy blocks consent to unverified publishers even for admins | Rare; the escape hatch is Option B (SMTP), or Mal does publisher verification via Partner Center (bigger lift) |
| "Need admin approval" AGAIN for JC after consent granted | Consent recorded against a different tenant (admin signed into a personal MSA or wrong directory) | Have the admin re-run the link and check the account picker shows an @initesports.com identity |

## Scenario 5 — "Unverified publisher — is this safe?"

Script: *"Expected. It's a private app we built solely for this CRM — it isn't published to
Microsoft's store, which is what 'verified publisher' means. Verify you're approving the right
app by matching the client ID on the one-pager: eb52d352-a24d-4f6e-b098-77774025b460. The
permissions are delegated-only: it can act only as a user who personally signs in (JC), and only
on JC's mailbox. Revoke anytime: admin deletes 'Init CRM Email' under Enterprise applications, or
JC removes it at myapps.microsoft.com — access dies immediately."*

## Scenario 6 — They can't/won't do OAuth: Option B (SMTP) walkthrough

1. Admin: godaddy.com → Email & Office dashboard → user **JC.GR@initesports.com** → email
   settings → toggle **SMTP Authentication** ON. (This is the switch behind our 7/30 error
   "SmtpClientAuthentication is disabled for the Tenant".) Can take up to a few hours to
   propagate.
2. JC: turn on two-step verification for the mailbox, then create an **app password**
   (account.microsoft.com → Security). If the app-password option never appears, the tenant's
   security defaults are blocking it — the admin has to allow app passwords, at which point OAuth
   (Option A) is honestly less work; steer back to it.
3. JC in the CRM: Settings → Email connections → Add SMTP connection —
   host `smtp.office365.com`, port 587 (TLS box UNticked), username = full address, password =
   the app password, IMAP host `outlook.office365.com`, IMAP port 993.
4. Remind them this path dies when Microsoft retires basic auth (slated after Dec 2026); OAuth is
   the durable answer.

Full field-by-field client guide: `connect-your-email.md` in this folder.

## Scenario 7 — Consent done, JC's Connect still fails

- Confirm the CRM services are up: https://crm.digitaldisconnections.com behind basic auth;
  JC must be logged into the CRM first (unauthenticated /api/oauth/microsoft/start 401s by
  design).
- Check `.env` still has MICROSOFT_CLIENT_ID/SECRET and web was kickstarted since any change:
  `launchctl kickstart -k gui/501/com.paperclip.crm.web`.
- Error on OUR callback during a real JC sign-in (not the admin-consent bounce of Scenario 2) is
  ours to debug — grab the error text and check web logs.

## Scenario 8 — due-diligence questions (asked 2026-08-12)

Their admin asked three questions; answered by email (drafted for Mal) + the attachment
`init-esports-data-handling.md` in this folder. The verified facts behind the answers:

1. **Why Mail.Read, not something narrower?** Microsoft Graph has no "read only replies to
   messages this app sent" permission — that granularity doesn't exist. The narrower read scope
   (Mail.ReadBasic) strips the properties reply-matching depends on (In-Reply-To header,
   bodyPreview). Code truth (`src/adapters/email/microsoft-oauth.ts` pollReplies): polls Inbox
   only, `$select` of internetMessageId/conversationId/subject/bodyPreview/receivedDateTime/
   from/internetMessageHeaders — never full bodies, never attachments; non-reply mail discarded.
   Be honest that the scope technically allows more; the controls are app behavior + instant
   revocation + delegated-only.
2. **Where does the data go?** Stored per reply: sender, subject, timestamp, one-line
   bodyPreview snippet, on the DD-operated box, own tenant. Tokens AES-256-GCM at rest, not
   logged. Reply sentiment (`src/engagement/reply-sentiment.ts`): keyword rules locally; ONLY if
   a tenant AI provider is configured does the snippet go to that provider (disclose this —
   it's in §5 of the data-handling doc). COMMITMENT MADE: deletion within 30 days of written
   request or end of engagement (data-handling doc §6).
3. **Who is digitaldisconnections.com?** Discnxt (operating via Digital Disconnections LTD — Mal's company); built,
   hosts, and maintains the CRM and registered the Entra app. One entity.

## After it's green — first-send checklist

1. Connection shows **active** in Settings → Email connections.
2. JC sends himself a test: approve one draft to a JC-controlled address; confirm it arrives
   from JC.GR@initesports.com and the unsubscribe footer + Dover postal address render.
3. Reply to the test from the other mailbox; confirm the CRM marks the lead replied (reply
   detection = the Mail.Read half of "receive").
4. SENDING_ENABLED is already true on this instance — there is no second switch to flip.
