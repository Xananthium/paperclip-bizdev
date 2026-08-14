# What we need from Init Esports to turn on email in the CRM

**Audience:** whoever owns/administers the Init Esports email account — normally the person who
pays for the GoDaddy account that initesports.com email lives under. Written 2026-08-11.

**The one-paragraph version:** The CRM sends and receives email *through JC's own mailbox*
(JC.GR@initesports.com), the same way the Outlook app on a phone does. Emails go out from JC's
real address and replies land in JC's normal inbox. To allow that, Microsoft requires a one-time
approval from your account administrator. It takes about five minutes, changes nothing else about
your email, and can be revoked at any time.

**No DNS changes, no new mailbox, no changes to how anyone else's email works.** Only JC's
mailbox is involved, and only after JC personally signs in and approves it.

---

## Option A — approve the app (preferred, ~5 minutes)

The CRM connects using Microsoft's official sign-in ("Sign in with Microsoft"). JC's password
never touches the CRM. Because your Microsoft 365 is a business account, Microsoft asks your
admin to approve the app once before JC can use it.

**The app being approved:**

| | |
|---|---|
| App name | **Init CRM Email** |
| Application (client) ID | `eb52d352-a24d-4f6e-b098-77774025b460` |
| Permissions requested | Send mail as the signed-in user, read the signed-in user's mail, sign-in/profile, and stay signed in (Mail.Send, Mail.Read, User.Read, offline_access) |
| Scope | **Delegated only** — it can only touch the mailbox of a user who personally signs in (JC). It has no access to any other mailbox or to the account itself. |

**How to approve — pick whichever is easiest:**

1. **Consent link (simplest).** While signed in as the Microsoft 365 admin for initesports.com,
   open:

   ```
   https://login.microsoftonline.com/common/adminconsent?client_id=eb52d352-a24d-4f6e-b098-77774025b460&redirect_uri=https://crm.digitaldisconnections.com/api/oauth/microsoft/callback
   ```

   Review the permissions Microsoft shows you and click **Accept**. Done.

2. **Approve JC's request.** Have JC click **Connect Microsoft 365 / Outlook** in the CRM
   (Settings → Email). If a "Need admin approval" screen appears, JC submits the request and the
   admin approves it from the Microsoft 365 / Entra admin center under
   **Enterprise applications → Admin consent requests**.

**Who is the admin?** For Microsoft 365 bought through GoDaddy, it's whoever can sign in to the
GoDaddy **Email & Office dashboard** (the GoDaddy account owner's login — not the webmail login).
If you're not sure you have a separate Microsoft admin login, GoDaddy support can confirm or reset
it — ask for "the admin credentials for our Microsoft 365 tenant."

**Note:** the approval screen may say the app is from an "unverified publisher." That's expected —
it's a private app built solely for this CRM, not published to a store. The client ID above is how
you confirm you're approving the right one.

**To revoke later:** Microsoft 365 admin center → Enterprise applications → Init CRM Email →
delete, or JC removes it at https://myapps.microsoft.com. Access ends immediately.

---

## Option B — enable SMTP Authentication (fallback)

Only needed if Option A can't be done. This is the older username-and-password method; Microsoft
is phasing it out (currently slated for after December 2026), so Option A is the better long-term
answer.

What the GoDaddy account owner does:

1. Sign in at godaddy.com with the **account owner** login (not webmail).
2. Open the **Email & Office dashboard**.
3. Select the user **JC.GR@initesports.com**.
4. In that user's settings, turn **SMTP Authentication** ON. (Currently it's off for the whole
   account — the error we hit was "SmtpClientAuthentication is disabled for the Tenant.")
5. JC then turns on two-step verification for the mailbox and creates an **app password**, which
   is what gets entered in the CRM — never the real password.

---

## What happens after approval

1. JC clicks **Connect Microsoft 365 / Outlook** in the CRM and signs in on Microsoft's own page.
2. The connection shows green. From then on, drafts JC approves are sent from
   JC.GR@initesports.com, and replies arrive in JC's regular inbox (the CRM also sees them so it
   can stop follow-ups to anyone who has answered).
3. Nothing sends automatically — every email is individually approved by JC before it goes out.

Questions or want to do this on a call together: jamal@digitaldisconnections.com or jc@digitaldisconnections.com.
