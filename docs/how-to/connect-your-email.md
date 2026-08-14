# How to connect your email to the Init Esports CRM

This guide is for the person whose mailbox will send the outreach (JC). It covers exactly what the
CRM asks for, where to find those values for each email provider, and what happens after you
connect. Written 2026-07-28 against the live system.

---

## What you're doing and why

The CRM writes the drafts. It does **not** own a mailbox of its own — it sends *through yours*, the
same way an email app on your phone does. That's deliberate:

- Replies come back to **your inbox**, where you'd expect them.
- The email comes **from your real address**, so it doesn't look like it came from a robot.
- Your customers can reply, forward, and search the thread normally.

To do that, the CRM needs your mailbox's outgoing (SMTP) details and, optionally, your incoming
(IMAP) details so it can notice when somebody replies.

**Nothing sends without you approving it, one email at a time.** Connecting your mailbox does not
start any sending.

---

## What the CRM asks for

Go to **Settings → Email connections → Add SMTP connection**. The form has these fields:

| Field | What it means | Required? |
|---|---|---|
| **From email** | The address the email is sent from — your real work address. | Yes |
| **From name** | The human name that shows up in the recipient's inbox, e.g. "JC Martinez". This is also what signs the bottom of every draft. | Recommended |
| **SMTP host** | Your provider's outgoing mail server (see the table below). | Yes |
| **Port** | Almost always **587**. Use 465 only with the TLS box ticked. | Yes |
| **TLS from start (port 465)** | Leave **unticked** for port 587. Tick it only if you're using port 465. | — |
| **Username** | Usually your full email address. | Yes |
| **Password / app password** | **Not your normal login password** for most providers — see "App passwords" below. | Yes |
| **IMAP host** | Incoming mail server. Optional, but without it the CRM can't tell when someone replies. | Recommended |
| **IMAP port** | **993**. | — |

When you hit **Connect**, the CRM immediately tries a real login. If the details are wrong it tells
you why and does **not** save a broken connection. A connection that goes green is a connection
that actually works.

---

## App passwords — the part that trips everyone up

Google, Yahoo, and most modern providers **will not** let an application log in with your everyday
password, even if it's correct. You have to generate a separate, single-purpose password called an
**app password**. It's a normal part of the setup, not a workaround.

Two things to know:

1. You usually must have **two-factor authentication turned on** before your provider will let you
   create an app password. If you don't see the option, that's why.
2. An app password is **as powerful as your real password** for mail. Paste it into the CRM once;
   don't email it to anyone. You can revoke it from your provider at any time, which instantly cuts
   the CRM off without touching your account.

---

## Settings by provider

### Gmail / Google Workspace

**Preferred: the "Connect Gmail / Google Workspace" button** on Settings → Email, when it's shown.
It signs you in on Google's own page (no password ever touches the CRM), asks for send +
read-replies permission, and you're done — reply tracking is included automatically, no IMAP
fields needed. The button only appears on deployments where the admin has configured Google
sign-in; if you don't see it, use the SMTP form below.

**Fallback: the SMTP form** with an app password:

| | |
|---|---|
| SMTP host | `smtp.gmail.com` |
| Port | `587` (TLS box unticked) |
| Username | your full Gmail address |
| Password | **App password**, 16 characters |
| IMAP host | `imap.gmail.com` — this is the same fixed server name for every Gmail account; it is not something you look up in your own settings |
| IMAP port | `993` |

**To create the app password:** Google Account → Security → turn on 2-Step Verification → search
"App passwords" → create one named for this CRM → copy the 16-character code it gives you. The
same app password covers both SMTP (sending) and IMAP (reply tracking).

### Microsoft 365 / Outlook / Hotmail

**Preferred: the "Connect Microsoft 365 / Outlook" button** on Settings → Email. It signs you in
on Microsoft's own page (no password ever touches the CRM), asks for send + read-replies
permission, and you're done. Use this whenever it's available — it keeps working after Microsoft
finishes retiring password sign-in.

**Fallback: the SMTP form below** — works only if your organization has "SMTP Authentication"
switched on, and only until Microsoft disables basic auth by default (currently slated for after
December 2026):

| | |
|---|---|
| SMTP host | `smtp.office365.com` (or `smtp-mail.outlook.com` for personal Outlook.com) |
| Port | `587` (TLS box unticked) |
| Username | your full email address |
| Password | app password (requires 2-step verification on the account), or your normal password if the org allows it |
| IMAP host | `outlook.office365.com` (personal: `imap-mail.outlook.com`) |
| IMAP port | `993` |

⚠️ **If the Connect button says** `SmtpClientAuthentication is disabled for the Tenant`, that's a
policy switch on Microsoft's side, not a wrong password. **365 bought through GoDaddy** (like
initesports.com): the toggle lives in GoDaddy's **Email & Office dashboard** (the GoDaddy account
owner's login, not webmail) → the user → email settings → enable SMTP Authentication. Or skip SMTP
entirely and use the OAuth button above.

### Yahoo Mail

| | |
|---|---|
| SMTP host | `smtp.mail.yahoo.com` |
| Port | `587` |
| Username | your full Yahoo address |
| Password | **App password** (required — Yahoo blocks normal passwords) |
| IMAP host | `imap.mail.yahoo.com` |
| IMAP port | `993` |

### A custom domain (e.g. you@initesports.com)

Your host — GoDaddy, Namecheap, Zoho, Google Workspace, whoever runs the mailbox — publishes these
settings under a name like "email client setup", "IMAP/SMTP settings", or "mail server settings".
You need the same five things: SMTP host, port, username, password, and the IMAP host. If you can
find the settings you'd type into Apple Mail or Outlook, those are exactly the values this form
wants.

---

## Do you actually need IMAP?

It's optional, and here's the honest trade-off:

- **With IMAP:** the CRM notices when a prospect replies, marks the lead as replied, stops any
  scheduled follow-up, and the reply counts toward the lead's score. This is how the system knows
  to leave someone alone once they've answered you.
- **Without IMAP:** sending still works perfectly. But the CRM is blind to replies — it will keep
  treating an answered lead as unanswered, and you'd have to mark things by hand.

Recommended: fill it in. It's two extra fields.

---

## What happens after you connect

1. Your connection shows as **active** in Settings → Email connections.
2. Your **From name** starts appearing as the signature on new drafts.
3. Drafts still pile up in **Approvals** and still go nowhere until you approve each one.
4. There's a separate master switch (`SENDING_ENABLED`) held by Mal that has to be on before any
   approved email can actually leave. Until he flips it, you'll see a red "Sending is disabled on
   this instance" banner on the Approvals page — that banner is the safety net, not a bug.

So the full sequence to first real email is: **connect mailbox → Mal arms sending → you approve a
draft → it sends from your address.**

---

## If it doesn't connect

The error message the form shows you is the message the mail server sent back. The common ones:

| What you see | What it usually means |
|---|---|
| "Invalid login" / "Username and Password not accepted" | You used your normal password instead of an app password. |
| "Authentication unsuccessful" (Microsoft) | Basic authentication is disabled on your organization's account — see the Microsoft note above. |
| Connection times out | Wrong host or port, or a network/firewall block. Double-check the host spelling first. |
| "Must issue a STARTTLS command first" | Port and TLS setting don't match. Use 587 with the TLS box **unticked**, or 465 with it **ticked**. |
| "Sending works, but the IMAP…" | The SMTP half is fine; the IMAP host/port for reply tracking is wrong. Fix it (Gmail: `imap.gmail.com` / 993) or clear the IMAP fields to connect without reply tracking. |
| "That sign-in method isn't set up on this deployment yet" | The Gmail/Microsoft button was used on a deployment where the admin hasn't configured that provider's sign-in. Use the SMTP form, or ask the admin to configure OAuth. |
| The provider's sign-in page says access was denied | You (or your admin) declined the permission screen — nothing was saved. Try the button again and accept. |

Nothing here can damage anything — a failed connection isn't saved. Try again with corrected
details as many times as you need.

---

## Security, briefly

- Your password is **encrypted (AES-256-GCM) before it's stored**. It is never shown back to you
  or to anyone else, and it isn't written into logs.
- The CRM only ever uses it to send mail you approved and to read replies to those messages.
- Revoking the app password in your provider's settings instantly and completely cuts off access.
- Every outbound email carries a one-click unsubscribe link and the company postal address
  (8 The Green #16297, Dover, DE 19901, US), which is what CAN-SPAM requires.
