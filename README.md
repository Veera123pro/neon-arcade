# Neon Arcade

A static browser arcade with local Tic-Tac-Toe, Firebase anonymous guest sign-in, online room codes, optional Google account linking, and a server-maintained wins leaderboard.

## 1. Create Firebase services

In Firebase Console, select project **neon-arcode**:

1. **Authentication → Sign-in method**: enable **Anonymous**. Enable **Google** if you want the optional account-link button.
2. **Firestore Database**: create the `(default)` database in your chosen region (you selected `nam5`). Start in production mode.
3. **Project settings → General → Your apps → Add app → Web**. Register the app and copy the config values.
4. Add your deployed website domain in **Authentication → Settings → Authorized domains**. For GitHub Pages, add `veera123pro.github.io`.
5. Paste the web config into `firebase-config.js`. Replace the API key, messaging sender ID, and app ID placeholders. Confirm `projectId` is `neon-arcode`; use the exact `authDomain`, `storageBucket`, and other values shown by Firebase.

Firebase web config is intended to be present in a browser app. Do not put service-account JSON, private keys, payment secrets, or admin credentials in this repository.

## 2. Install and deploy

Install Node.js 20+ and the Firebase CLI:

```bash
npm install -g firebase-tools
firebase login
firebase use --add
```

Select `neon-arcode` when prompted. From the repository root deploy database rules, functions, and hosting:

```bash
firebase deploy --only firestore:rules,functions,hosting
```

The first Functions deployment may ask you to enable billing (Blaze plan) and required Google Cloud APIs. Functions are required for trusted match result and leaderboard writes. If you cannot enable Functions, the game rooms still work but leaderboard scores will not be recorded. Never make leaderboard writes open to every client as a shortcut.

For local preview:

```bash
firebase emulators:start --only hosting,auth,firestore,functions
```

Or serve the static files locally with any HTTP server; browsers may block ES modules from `file://` URLs.

## 3. Use the game

Open the hosted site. A guest is signed in anonymously. Enter a display name, create a room, and share the six-character code. Your friend opens the site on another device and joins with that code. Sign-in remains guest-only unless you choose **Link Google**.

## 4. GitHub Pages alternative

The existing repository can also be hosted on GitHub Pages. Keep all app files in the published root and add `veera123pro.github.io` as an authorized Firebase domain. If you use a custom domain, add that domain as well. Firebase Hosting is the suggested path because this setup deploys Hosting, Firestore rules, and Functions together.

## 5. Accounts, leaderboard, and monetization

- Guest users get a Firebase anonymous UID. Linking Google is optional and preserves the same UID where Firebase can link the credential successfully.
- The leaderboard is publicly readable and only the trusted Cloud Function can write it. The function resolves a finished Tic-Tac-Toe board and increments the winner's score.
- Cosmetic purchases and paid tournaments are deliberately not implemented. Before taking payments, add a trusted backend (for example Stripe Checkout through callable functions), purchase validation, refunds/terms, age and regional compliance checks, and anti-cheat review. Do not put payment secret keys in browser code. Do not use this prototype for real-money wagers.

## Important limitations

This is a starter implementation, not a production-hardened competitive game. Anonymous accounts can be lost when browser storage is cleared, room documents currently have no automatic expiry, and display names are not reserved. Add App Check, rate limits, room cleanup, abuse reporting, privacy/terms pages, monitoring, and security-rule testing before a public launch. Test Firestore rules in the Emulator Suite before changing them.
