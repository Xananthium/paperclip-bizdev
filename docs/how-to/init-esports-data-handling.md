# Email Data Handling Summary — Init Esports CRM

**Provider:** Discnxt ("we") · jamal@digitaldisconnections.com · jc@digitaldisconnections.com
**Customer:** Init Esports
**Covers:** the mailbox connection between JC.GR@initesports.com and the Init Esports CRM at
crm.digitaldisconnections.com. Version 2026-08-12.

## 1. What access is granted

The CRM connects to JC's mailbox through Microsoft's official sign-in (OAuth). Permissions are
**delegated**: the app can act only as the user who personally signed in (JC), only on that one
mailbox, and only while that sign-in remains active. It has no access to any other mailbox,
account settings, files, or the Microsoft 365 account itself. JC's password is never seen or
stored by the CRM.

## 2. What the app does with the mailbox

- **Send:** sends only emails that JC has individually approved in the CRM, from JC's own
  address. Nothing sends automatically.
- **Read:** periodically checks the Inbox for new mail and retrieves only sender, subject,
  date/time, message-routing headers, and a one-line preview. It does **not** retrieve full
  email bodies or attachments. Messages that are not replies to emails the CRM itself sent are
  discarded immediately and never stored.

## 3. What is stored, and where

For each detected reply to CRM outreach, we store: sender name and address, subject, received
time, and the one-line preview, attached to the matching contact record — so the CRM can mark
the contact as "replied," stop any scheduled follow-ups, and (if the reply asks to stop being
contacted) suppress all future outreach to that person.

This data is stored in the Init Esports CRM database on infrastructure owned and operated by
Discnxt in the United States. Init Esports' data lives in its own tenant and is
never shared with, or visible to, any other customer.

## 4. Security

- Mailbox access tokens are encrypted at rest (AES-256-GCM), are never displayed to anyone, and
  are excluded from logs.
- The public CRM endpoint is HTTPS-only and sits behind authentication.
- Access to stored data is limited to Init Esports' own CRM login(s) and Discnxt's
  operator for maintenance and support.

## 5. Third parties

Sending and reading happen directly between the CRM and Microsoft — there is no email
intermediary. If an AI drafting service is enabled on the account (used to draft outreach text),
the one-line reply preview may be sent to that same service solely to classify the reply
(interested / not interested / unsubscribe request). No full email content, attachments, or
mailbox credentials are ever shared with any third party. We do not sell or share data with
anyone else, period.

## 6. Retention and deletion

Reply records are retained as part of the CRM's contact history while Init Esports uses the
service. On written request, or at the end of the engagement, we will delete Init Esports' CRM
data — including all stored reply records — within 30 days and confirm in writing.

## 7. Revocation — your kill switch

Access can be terminated by Init Esports at any time, without our involvement, and takes effect
immediately:

- Your Microsoft 365 admin removes the app "Init CRM Email" under Enterprise applications, or
- JC removes it at https://myapps.microsoft.com.

Revoking access stops all sending and reading instantly; it does not require our cooperation.

## 8. Questions

jamal@digitaldisconnections.com or jc@digitaldisconnections.com — happy to walk through any of this on a call, and to sign this document
if a countersigned copy is useful for your records.
