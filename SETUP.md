# Android and Firebase setup

This adds Firebase sign-in, shop-scoped Firestore sync, and a Capacitor Android app while keeping the existing billing and reports UI. The app does **not** load billing data or claim cloud sync until Firebase is configured and the user is authenticated.

## 1. Configure Firebase

1. The Firebase Web app configuration is already set in `src/firebase-config.js` for project `web-app-ef3c9`. These identifiers are public client config; never put a service-account key in this app.
2. In Firebase Authentication, select **Get started**, then enable **Email/Password** and **Phone** under Sign-in method. Configure phone regions, SMS quotas, and test numbers in the Firebase console. Email/password accounts must verify their email before joining or creating a shop.
3. Create the Cloud Firestore database, then publish this repository's `firestore.rules` in the Firebase console (Firestore → Rules). Do not use open/test-mode rules. Until these Console steps are complete, login and cloud data sync may return Firebase setup errors.
4. Use a unique invitation for each staff member. Invite an email address for a verified email/password account or a phone in E.164 format (for example, `+919876543210`) for an SMS-authenticated account. Staff must sign in with the invited identity.

## 2. Install and prepare Android

Install Node.js 22.12+ (Node 24 is supported), npm, a current JDK, and Android Studio with its Android SDK. From this project directory:

```powershell
npm install
npm run cap:add:android
```

In Firebase project settings, register an Android app whose package name is `com.vishwasretail.workspace`. Download its `google-services.json` into `android/app/` (do not commit it). The generated Gradle project includes the Google Services Gradle plugin (version `4.5.0`) and applies it when that file is present. The Firebase web `authDomain` is configured in `capacitor.config.ts`.

Then build the web bundle and sync native dependencies:

```powershell
npm run cap:sync
npm run cap:open
```

Build/sign the APK from Android Studio or with the Android Gradle wrapper after installing the JDK/SDK. For SMS auth, test on a real Android device as well as configured Firebase test numbers; Firebase may also require the app's signing SHA-1/SHA-256 fingerprints in project settings.

## 3. Data and access model

- A shop owner's Firebase UID is the shop ID. Shop records, membership, settings, and billing records live under that shop path; Firestore rules require membership for reads/writes.
- Staff join with the invitation code generated in the authenticated owner's **Settings → Shop team** page. Codes are tied to the invited email or verified phone, expire after seven days, and cannot grant membership to another shop.
- The shop data is stored in Firestore documents grouped by record type, and records are synchronized across signed-in devices. Every staff member currently has full billing-data access; granular staff roles are not implemented.
- Bills are first saved in the current browser's shop-keyed `localStorage` cache, then synchronized to `shops/{shopId}/records/invoices/items/{billId}` in Firestore. Bill payment records are stored under `shops/{shopId}/records/payments/items/{paymentId}`. The Billing page lists saved bills and lets users edit active bills; saving an edit adjusts product stock and the bill's linked payments.
- Existing browser `localStorage` data is **not imported automatically**. During owner shop creation, the explicit checkbox opts into migrating data on that device into that new shop. Declining does not overwrite the legacy local data; subsequent app caches are keyed by shop. Keep a separate backup before migration. Local backups remain on the device; they are not a cloud restore mechanism.
- The optional app PIN remains device-local and is never uploaded to Firestore; Firebase sign-in protects the shared shop on every device.
- Billing continues to save a local device copy first and then sync to Firestore. A visible sync error means the cloud copy may be behind; reconnect and retry before relying on another device.
- Firebase web configuration and Android's `google-services.json` are required. Until configured, the app stays at a setup screen and does not load the local shop database.

## Local web preview

After configuring Firebase, run `npm run dev` and open the displayed local URL. Web SMS sign-in uses Firebase's reCAPTCHA flow; Android SMS sign-in uses the native Capacitor Firebase Authentication plugin, then establishes the matching Firebase JavaScript SDK session used by Firestore.

## Account sign-up and phone sign-in

- Select **Create account** on the sign-in screen to open the separate registration form. Enter a valid email and matching password fields (at least 6 characters). Email verification is not required; after account creation, the next screen lets an owner create a shop or a staff member join with an invitation code.
- Email invitations for staff still require the invited account to have a verified email. An email already registered should use **Sign in** or **Reset password** instead.
- For phone sign-in, enter an international number such as `+919876543210`; Indian 10-digit numbers are also accepted and normalized to `+91`. Complete reCAPTCHA, request the SMS, and enter its code. A new phone number becomes an account after successful OTP verification.
- Phone SMS delivery depends on Firebase Authentication → Sign-in method → Phone, the project's SMS region policy and quota, and Firebase billing/anti-abuse checks. The site domain must be listed under Authentication → Settings → Authorized domains (`127.0.0.1` for this local preview). If SMS is blocked or quota-limited in Firebase, the site displays the returned reason; resolve the project setting or quota in Firebase Console.
