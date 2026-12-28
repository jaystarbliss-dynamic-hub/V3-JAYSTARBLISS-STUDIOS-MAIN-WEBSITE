# Official Troubleshooting Playbooks

> Complete Interactive Playbooks: https://jaystarblissstudios.com/help

## User Cannot Find Their Dashboard
- **Help URL**: https://jaystarblissstudios.com/help/cannot-find-dashboard
- **Description**: Visitor or registered user cannot locate the correct Student, Parent, Tutor, School, or Admin portal URL.
- **Roles Affected**: Student, Parent, Tutor / Staff, School Administrator, Admin
- **Where It Occurs**: Public navigation, bookmarks, and post-login workspace selection at /portal.
- **Symptoms**: Only seeing the public homepage navbar instead of a portal dashboard.; Following an outdated link such as /login, /student/login, or /tutor/login.; Holding multiple roles and not seeing the desired role workspace immediately.
- **Possible Causes**: User is not signed in yet, so protected /portal/* routes redirect back to /portal.; Multi-role user selected a different default workspace on a previous session.; Installed standalone PWA opens directly on /portal without showing marketing navigation.
- **Requirements**: An active registered account with an assigned role.; Valid login credentials or linked Google account.

### Step-by-Step Resolution
1. Navigate to https://jaystarblissstudios.com/portal.
2. Sign in using Email, Username, Student Access Code, or Google.
3. If you hold more than one role (e.g. Parent and Tutor), visit /portal?switch=1 to choose the target workspace.
4. Verify your dashboard loads under /portal/student, /portal/parent, /portal/staff, /portal/school, or /admin.

- **Expected Outcome**: Your authorised portal sidebar, overview metrics, and navigation tabs load automatically.
- **Alternative Path**: Clear stale browser session storage or open an incognito window to sign into /portal cleanly.
- **When Admin/Support Is Required**: If you sign in successfully but your account displays the wrong role or shows no assigned workspace.
- **Official Escalation**: Email support@jaystarblissstudios.com or message WhatsApp +234 707 763 8925 with your registered email.

## User Cannot Log In
- **Help URL**: https://jaystarblissstudios.com/help/cannot-log-in
- **Description**: Sign-in attempt at /portal fails with invalid credentials, unrecognised identifier, or sign-in block.
- **Roles Affected**: Student, Parent, Tutor / Staff, School Administrator, Admin
- **Where It Occurs**: Unified login screen at /portal.
- **Symptoms**: Error indicating incorrect password, email, or username.; Google Sign-In reports no matching account or wrong email.; Student Access Code does not sign in.
- **Possible Causes**: Typo in email, username, or case-sensitive password.; Signing in with a Google account that was not used during registration or linked in Portal Settings.; Account is suspended/disabled or belongs to an incomplete registration that never finished setup.
- **Requirements**: Account record exists in Firebase Auth / registered portal directory.; Account status is active (not suspended or disabled).

### Step-by-Step Resolution
1. Check Caps Lock and re-enter your exact email, username, or Student Access Code.
2. If unsure, click Forgot Password to trigger a reset email via /portal.
3. If your child or school learner uses an access code, confirm the exact current code with their Parent or School Portal Credentials tab.
4. If Google popup is blocked by browser privacy settings, allow popups or wait for redirect fallback.

- **Expected Outcome**: Authenticated redirect to your role workspace (/portal/student, /portal/parent, /portal/staff, /portal/school, or /admin).
- **Alternative Path**: Sign in with password first, then link Google inside your Portal Settings for future one-click access.
- **When Admin/Support Is Required**: When password reset succeeds yet sign-in still reports the account is unrecognised or disabled.
- **Official Escalation**: Contact Technical Support at support@jaystarblissstudios.com or WhatsApp +234 707 763 8925.

## Email Address Already Exists
- **Help URL**: https://jaystarblissstudios.com/help/email-already-exists
- **Description**: Registration stops with a message stating the email address is already registered.
- **Roles Affected**: Parent, Individual Student, Tutor, Partner School
- **Where It Occurs**: /register and /school-partnership account creation steps.
- **Symptoms**: Inline warning under the email field or submission toast stating the email is already in use.; Unable to complete /register or /school-partnership.
- **Possible Causes**: You previously started registration, applied for a programme, or signed in with Google using this email.; A parent or partner role already exists on the same email.
- **Requirements**: Use an unused email OR sign in to the existing account at /portal.

### Step-by-Step Resolution
1. Navigate to https://jaystarblissstudios.com/portal.
2. Enter the email and your password, or select Forgot Password to set a new password.
3. Once signed in, enrol in new courses or manage children inside your existing portal.

- **Expected Outcome**: Seamless access to your existing account without fragmented records.
- **Alternative Path**: If registering a separate independent learner or organisation, use a distinct dedicated email address.
- **When Admin/Support Is Required**: If you believe an unauthorised party registered your email or an abandoned registration blocks your email.
- **Official Escalation**: Email support@jaystarblissstudios.com or WhatsApp +234 707 763 8925 for account lookup.

## Email Verification Does Not Arrive
- **Help URL**: https://jaystarblissstudios.com/help/email-verification-missing
- **Description**: User registers or requests email verification but does not see the verification link in their primary inbox.
- **Roles Affected**: Parent, Individual Student, Tutor, School Admin
- **Where It Occurs**: Post-registration inbox and Portal Settings email verification.
- **Symptoms**: No verification email visible after submitting /register or /school-partnership.
- **Possible Causes**: Message routed to Spam, Junk, or Promotions folder.; Email typo during registration form entry.; Strict school or corporate domain firewall holding external mail.
- **Requirements**: Valid deliverable inbox with no full storage quota.

### Step-by-Step Resolution
1. Check Spam/Junk and Promotions tabs.
2. Sign in at /portal and trigger a fresh verification resend where offered.
3. If a typo was made in the email address, contact support with your full name and phone number.

- **Expected Outcome**: Verification email received and address confirmed.
- **Alternative Path**: Link a verified Google Sign-In email in Portal Settings once signed in.
- **When Admin/Support Is Required**: When the registered email contains a typo or domain mail servers persistently bounce delivery.
- **Official Escalation**: Contact support@jaystarblissstudios.com or WhatsApp +234 707 763 8925.

## Password Reset Is Unsuccessful
- **Help URL**: https://jaystarblissstudios.com/help/password-reset-unsuccessful
- **Description**: User cannot receive a password reset link or the new password fails when submitted.
- **Roles Affected**: Student, Parent, Tutor, School Admin, Admin
- **Where It Occurs**: Forgot Password flow at /portal.
- **Symptoms**: Reset email never arrives.; Reset link shows expired or invalid.; Account uses a username/access code instead of a personal email.
- **Possible Causes**: Entering a username or Student Access Code into the email reset box (must be an email address).; Clicking an older expired reset link after requesting multiple resets.; Managed child/school student account that uses a Parent/School-issued access code instead of email.
- **Requirements**: Valid account email address (or parent/school manager for managed student access codes).

### Step-by-Step Resolution
1. For email accounts, request one fresh reset on /portal, wait 3 minutes, and use only the latest email link.
2. For managed students signing in with an Access Code, ask your Parent (/portal/parent) or School Admin (/portal/school/credentials) to reset or view your student PIN/code.

- **Expected Outcome**: Password updated and immediate sign-in allowed at /portal.
- **Alternative Path**: Use linked Google Sign-In if previously connected in Portal Settings.
- **When Admin/Support Is Required**: When an institutional or user account lacks a working recovery email.
- **Official Escalation**: Support WhatsApp +234 707 763 8925 or support@jaystarblissstudios.com.

## Registration Form Does Not Submit
- **Help URL**: https://jaystarblissstudios.com/help/registration-form-not-submitting
- **Description**: Clicking Submit or Next on /register or /school-partnership stalls or shows validation warnings.
- **Roles Affected**: Parent, Individual Student, Tutor, Partner School
- **Where It Occurs**: /register and /school-partnership.
- **Symptoms**: Button appears disabled or returns focus to an earlier field with red error text.
- **Possible Causes**: Mandatory legal consent or guardian attestation checkbox unticked.; Username or email already claimed by another user.; Password confirmation mismatch or weak password.; Tutor role missing CV/portfolio URL or schedule selections.
- **Requirements**: All required step fields completed accurately with unique email and username.

### Step-by-Step Resolution
1. Inspect inline red error messages on each step.
2. Adjust username if prompted that it is already in use.
3. Ensure passwords match and consent boxes are checked, then click Create Account / Submit.

- **Expected Outcome**: Account created cleanly, verification email triggered, and confirmation screen shown.
- **Alternative Path**: Try a fresh modern browser tab without aggressive script-blocking extensions.
- **When Admin/Support Is Required**: If a technical server/network error persists after confirming all fields.
- **Official Escalation**: WhatsApp Admissions Desk +234 913 052 9010 or support@jaystarblissstudios.com.

## User Gets Redirected to the Wrong Dashboard
- **Help URL**: https://jaystarblissstudios.com/help/redirected-to-wrong-dashboard
- **Description**: After login or clicking a portal link, user lands on a different role workspace than intended.
- **Roles Affected**: Student, Parent, Tutor / Staff, School Admin
- **Where It Occurs**: Post-login routing and protected route guards.
- **Symptoms**: Landing on /portal/student when expecting /portal/parent, or vice versa.
- **Possible Causes**: Signing in with Google linked to a different role account.; Preferred workspace cached from an earlier session on a multi-role profile.; Trying to open a /portal/staff or /portal/parent URL while logged in as a student.
- **Requirements**: Valid authorised workspace membership for the target role.

### Step-by-Step Resolution
1. Log out completely from your current portal session.
2. Visit /portal?switch=1 and sign in with the exact credentials for the target account.
3. Pick the correct workspace card when prompted.

- **Expected Outcome**: Browser navigates cleanly to the chosen role dashboard.
- **Alternative Path**: Use separate browser profiles when managing both a student session and a parent session on the same device.
- **When Admin/Support Is Required**: If your account was registered under the wrong role and requires role reassignment.
- **Official Escalation**: Email support@jaystarblissstudios.com with your name and intended role.

## A Dashboard Section Is Missing
- **Help URL**: https://jaystarblissstudios.com/help/dashboard-section-missing
- **Description**: Expected tabs such as Billing, Coding Lab, Assessments, or Courses do not appear in the portal sidebar.
- **Roles Affected**: Student, Individual Student, Parent
- **Where It Occurs**: Student and Parent portal sidebars and capability guards.
- **Symptoms**: Student cannot find Payments/Billing.; Newly registered Individual Student sees only onboarding status.; Coding Lab Assessment route redirects back to /portal/student.
- **Possible Causes**: Restricted Individual Student onboarding is still pending approval, signed agreement, or payment.; Student is managed by a Parent or Partner School (Parent/School handles billing).; Account has an overdue payment lock or programme does not include Coding Lab / Assessments.
- **Requirements**: Active approved enrolment with settled tuition and required capability flags.

### Step-by-Step Resolution
1. Review any onboarding checklist or payment notice shown on your portal home screen.
2. Sign any pending agreement in Agreements, then settle any issued invoice in Payments (by Parent, School Admin, or Independent Student).
3. Refresh the portal page after confirmation.

- **Expected Outcome**: All eligible Courses, Assessments, Resources, Schedules, and Coding Lab tabs unlock immediately.
- **Alternative Path**: Contact Admissions or your Parent/School Coordinator to verify your programme assignment.
- **When Admin/Support Is Required**: When tuition and agreements are completed yet your portal remains in restricted state.
- **Official Escalation**: Open Support inside your portal or message WhatsApp +234 707 763 8925.

## A Page Does Not Load
- **Help URL**: https://jaystarblissstudios.com/help/page-does-not-load
- **Description**: Page hangs on the loader, shows a blank view after a release, or fails to fetch catalogue data.
- **Roles Affected**: All
- **Where It Occurs**: Any public or portal route.
- **Symptoms**: Infinite loading spinner; ChunkLoadError after a site update; Catalogue retry notice
- **Possible Causes**: Stale Service Worker cache after deployment; Intermittent network drop; Browser privacy shield blocking scripts
- **Requirements**: Stable HTTPS internet access with JavaScript enabled for interactive views.

### Step-by-Step Resolution
1. Reload the page cleanly using Ctrl/Cmd+Shift+R.
2. Check browser console/extensions if Firebase domains are blocked by corporate firewalls.
3. Retry on an alternate network or incognito tab.

- **Expected Outcome**: Latest application bundle loads cleanly.
- **Alternative Path**: For programme details without JavaScript, access /ai/programmes.json or /ai/knowledge/programmes.md directly.
- **When Admin/Support Is Required**: When multiple devices and networks reproduce a persistent 404 or broken route.
- **Official Escalation**: Report the exact URL to support@jaystarblissstudios.com.

## A Programme Is Not Visible
- **Help URL**: https://jaystarblissstudios.com/help/programme-not-visible
- **Description**: Visitor searches for a course name but does not see a card on the first screen.
- **Roles Affected**: Visitor, Parent, Student, School
- **Where It Occurs**: /programs catalogue and search filters.
- **Symptoms**: Search yields empty state under a filtered tab; Only parent track card appears at top level
- **Possible Causes**: Category filter restricted to another root academy.; Course is a nested child stage inside a series—open the parent programme details page to view its child modules.; Programme is still a Draft or has been Archived by admins.
- **Requirements**: Programme status is PUBLISHED and not archived.

### Step-by-Step Resolution
1. Reset filter to All Four Programmes on /programs?tab=catalog#catalog-section.
2. Search by keyword or open the matching primary academy.
3. Inspect /ai/programmes.json to view the complete flat searchable directory of published programmes.

- **Expected Outcome**: Published programme located with current availability and fee details.
- **Alternative Path**: Message Admissions on WhatsApp (+234 913 052 9010) to check upcoming cohort dates.
- **When Admin/Support Is Required**: When an announced programme still needs to be published by the curriculum team.
- **Official Escalation**: WhatsApp Admissions +234 913 052 9010 or support@jaystarblissstudios.com.

## User Cannot Complete Enrolment
- **Help URL**: https://jaystarblissstudios.com/help/cannot-complete-enrolment
- **Description**: Enrol button is unavailable, or enrolment cannot proceed past selection/approval.
- **Roles Affected**: Parent, Individual Student, Visitor
- **Where It Occurs**: /programs/:slug and in-portal programme explore.
- **Symptoms**: Enrol button disabled or labelled Paused/Completed; Notice stating parent account must enrol
- **Possible Causes**: Programme status is PAUSED, COMPLETED, or enrollmentControls.allowApplications is false.; Parent-managed student attempting self-enrolment.; Pending admissions review or unsigned agreement for an existing application.
- **Requirements**: Programme applications open + valid eligible account role (Parent or Independent Student).

### Step-by-Step Resolution
1. Confirm applicationsOpen is active on the programme details page.
2. Sign in as a Parent (/portal/parent) if enrolling a dependent child.
3. Check your portal Notifications and Agreements tab to complete any pending approval or signature step.

- **Expected Outcome**: Enrolment application submitted cleanly and invoice/access scheduled.
- **Alternative Path**: Request placement guidance via /contact or Admissions WhatsApp +234 913 052 9010.
- **When Admin/Support Is Required**: When requesting prerequisite exemption or reopening a closed cohort.
- **Official Escalation**: Admissions WhatsApp +234 913 052 9010 or support@jaystarblissstudios.com.

## Payment Confirmation Is Not Displayed
- **Help URL**: https://jaystarblissstudios.com/help/payment-confirmation-missing
- **Description**: User completed payment at checkout, but the portal still shows unpaid or pending status.
- **Roles Affected**: Parent, Individual Student, School Admin
- **Where It Occurs**: Portal Payments / Billing tabs after Paystack redirect.
- **Symptoms**: Invoice still shows Pending/Unpaid immediately after bank/card transfer; Access still locked after checkout
- **Possible Causes**: Browser closed before Paystack redirect completed callback verification.; Bank transfer confirmation still propagating asynchronously to Paystack webhook.; Signed into a child student account instead of the Parent payer account.
- **Requirements**: Completed payment under an active invoice reference.

### Step-by-Step Resolution
1. Wait 1–2 minutes and reload the payer’s Portal Payments tab.
2. Submit a Billing Payment Query inside the portal if bank transfer took longer.
3. Escalate to support@jaystarblissstudios.com with your registered email and Paystack email receipt if unresolved after 15 minutes.

- **Expected Outcome**: Invoice marked Paid and portal access unlocked.
- **Alternative Path**: Check spam for Paystack receipt to verify whether the debit actually settled before retrying.
- **When Admin/Support Is Required**: Whenever an asynchronous bank transfer requires manual treasury verification.
- **Official Escalation**: Portal Billing Query / Support tab or support@jaystarblissstudios.com.

## An Uploaded File Is Rejected
- **Help URL**: https://jaystarblissstudios.com/help/uploaded-file-rejected
- **Description**: File upload fails or shows an unsupported file type/size or invalid URL error.
- **Roles Affected**: Student, Parent, Tutor / Staff, School Admin
- **Where It Occurs**: Profile avatar uploads, assignment submissions, tutor CVs, and admin media forms.
- **Symptoms**: Toast or field warning during image upload, assignment submission, or tutor application.
- **Possible Causes**: Unsupported file extension (e.g. HEIC camera photo or executable file).; File exceeds maximum allowed byte size.; External link entered without https://.
- **Requirements**: Permitted file type, compliant size, and authenticated upload session where required.

### Step-by-Step Resolution
1. Convert photos to PNG/JPG or documents to PDF.
2. Compress large images/PDFs before re-uploading.
3. Verify stable internet so cloud media upload finishes before submitting the form.

- **Expected Outcome**: File uploads and attaches cleanly.
- **Alternative Path**: Share a valid read-accessible https:// Google Drive PDF link where link input is supported.
- **When Admin/Support Is Required**: If compliant small PNG/PDF uploads repeatedly fail across devices.
- **Official Escalation**: WhatsApp +234 707 763 8925 or support@jaystarblissstudios.com.

## Session Expires Unexpectedly, Button Unresponsive, or Access-Permission Error
- **Help URL**: https://jaystarblissstudios.com/help/session-timeout-or-permission-error
- **Description**: User is signed out, a modal/popup action fails to launch, or a portal view reports insufficient permissions.
- **Roles Affected**: Student, Parent, Tutor / Staff, School Admin, Admin
- **Where It Occurs**: Protected /portal/* and /admin/* routes or OAuth/checkout buttons.
- **Symptoms**: Redirected back to /portal after idle period.; Popup button fails silently.; Permission-denied warning when opening a record.
- **Possible Causes**: Idle session timeout for security.; Popup blocker or third-party cookie restriction.; Attempting an action reserved for Parent, School Admin, Tutor, or Studio Admin.
- **Requirements**: Fresh authenticated session with the required role scope.

### Step-by-Step Resolution
1. Re-authenticate cleanly at /portal.
2. Allow popups for jaystarblissstudios.com.
3. Switch to the right workspace via /portal?switch=1 if performing a parent or tutor task.

- **Expected Outcome**: Fresh token issued and authorised action completes normally.
- **Alternative Path**: Use standard email/password sign-in if popup blockers prevent Google popup flow.
- **When Admin/Support Is Required**: When an authorised user receives repeated permission errors on their own assigned student, class, or school record.
- **Official Escalation**: Support WhatsApp +234 707 763 8925 or support@jaystarblissstudios.com.
