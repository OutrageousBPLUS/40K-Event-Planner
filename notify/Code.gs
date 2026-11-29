/**
 * 40K Event Planner: account-request emails (Google Apps Script, free, no billing card).
 *
 * When someone asks for access, this sends:
 *   1. the applicant: "your account will be reviewed when the Administrator has a moment"
 *   2. the Admins: who is asking, which access level they'd like, and why
 *
 * SETUP (about 10 minutes, once)
 *   1. Go to https://script.google.com with the Google account the emails should come from > New project.
 *   2. Delete what's in Code.gs, paste this whole file, and save.
 *   3. Project Settings (gear) > Script Properties > Add property:
 *         ADMIN_EMAILS = first.admin@example.com, second.admin@example.com
 *      (Type the addresses there, not in this file.)
 *   4. Back in the editor, choose testSetup in the function list > Run. Approve the permissions
 *      (send email as you, and connect to an external service). Check the Admins got the test email.
 *   5. Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone. Deploy.
 *   6. Copy the Web app URL (it ends in /exec) into NOTIFY_URL near the top of index.html.
 *   After changing this code later: Deploy > Manage deployments > edit > Version: New version.
 *
 * SAFETY: the web address is public, so nothing the caller types is trusted. The caller sends only
 * their Firebase sign-in token. Google confirms it, the email address must be confirmed, and that
 * person must have a pending request in the database (read with their own token, under the database
 * rules). Mail only goes to that confirmed address and to ADMIN_EMAILS.
 */
const API_KEY = 'AIzaSyBpdinOH7NvK6Bc7r8HyXMSoXHGCm58DVc';   // the public web key, same as in index.html (not a secret)
const PROJECT_ID = 'k-event-planner';
const APP_URL = 'https://outrageousbplus.github.io/40K-Event-Planner/';
const REQUESTS_PER_DAY = 20;                 // stops a flood of sign-ups using up the daily email allowance
const REPEAT_AFTER_MS = 24 * 60 * 60 * 1000; // at most one set of emails per person per day

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    return reply(handle(String(JSON.parse(e.postData.contents).idToken || '')));
  } catch (err) {
    console.error(err);
    return reply({ ok: false });
  } finally {
    lock.releaseLock();
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle(idToken) {
  if (!idToken || idToken.length > 5000) return { ok: false };

  const look = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY,
    { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true });
  if (look.getResponseCode() !== 200) { console.warn('Sign-in check failed: ' + look.getContentText()); return { ok: false }; }
  const user = (JSON.parse(look.getContentText()).users || [])[0];
  if (!user || !user.emailVerified) return { ok: false };
  const email = String(user.email || '').toLowerCase();
  if (!/^[^\s,;<>"]+@[^\s,;<>"]+\.[^\s,;<>"]+$/.test(email)) return { ok: false };

  const doc = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
    '/databases/(default)/documents/users/' + encodeURIComponent(email),
    { headers: { Authorization: 'Bearer ' + idToken }, muteHttpExceptions: true });
  if (doc.getResponseCode() !== 200) { console.warn('No request found: ' + doc.getResponseCode()); return { ok: false }; }
  const fields = JSON.parse(doc.getContentText()).fields || {};
  const field = function (name, max) { return String((fields[name] && fields[name].stringValue) || '').slice(0, max); };
  if (field('role', 20) !== 'pending') return { ok: false };

  const props = PropertiesService.getScriptProperties();
  const now = Date.now();
  const sentKey = 'sent_' + email;
  if (now - Number(props.getProperty(sentKey) || 0) < REPEAT_AFTER_MS) return { ok: true };

  const dayKey = 'count_' + new Date().toISOString().slice(0, 10);
  const count = Number(props.getProperty(dayKey) || 0);
  const admins = adminList();
  if (count >= REQUESTS_PER_DAY || MailApp.getRemainingDailyQuota() < admins.length + 1) return { ok: false };
  props.setProperty(dayKey, String(count + 1));

  // Fixed wording only: nothing the applicant typed goes into their own email.
  MailApp.sendEmail({
    to: email, name: '40K Event Planner', subject: '40K Event Planner: we received your account request',
    body: 'Thanks for signing up for the 40K Event Planner.\n\n' +
      'Your account will be reviewed when the Administrator has a moment. Until it is approved you won\'t be able to see the data.\n\n' +
      APP_URL + '\n\nIf you didn\'t ask for this, you can ignore this email.'
  });

  if (admins.length) {
    const levels = { view: 'View Only', modify: 'Modify', admin: 'Admin' };
    const oneLine = function (text) { return text.replace(/[\r\n]+/g, ' '); };
    MailApp.sendEmail({
      to: admins.join(','), name: '40K Event Planner', subject: '40K Event Planner: new account request from ' + email,
      body: 'A new account is waiting for review.\n\n' +
        'Email: ' + email + '\n' +
        'Name: ' + (oneLine(field('name', 100)) || 'not given') + '\n' +
        'Access they asked for (not granted): ' + (levels[field('requestedRole', 20)] || 'not stated') + '\n' +
        'Reason (typed by the applicant):\n' + (field('reason', 500) || 'not given') + '\n\n' +
        'Approve or deny it in the app under Settings > Security > Users:\n' + APP_URL
    });
  }
  props.setProperty(sentKey, String(now));
  return { ok: true };
}

function adminList() {
  return String(PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '')
    .split(',').map(function (a) { return a.trim(); }).filter(function (a) { return a.indexOf('@') > 0; });
}

/** Run once from the editor: asks for the permissions and sends a test email to the Admins. */
function testSetup() {
  const admins = adminList();
  if (!admins.length) throw new Error('Add the ADMIN_EMAILS script property first (Project Settings).');
  UrlFetchApp.fetch(APP_URL, { muteHttpExceptions: true });
  MailApp.sendEmail({ to: admins.join(','), name: '40K Event Planner', subject: '40K Event Planner: email test',
    body: 'Account-request emails are set up. Emails left today: ' + MailApp.getRemainingDailyQuota() });
}
