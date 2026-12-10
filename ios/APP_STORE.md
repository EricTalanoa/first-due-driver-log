# App Store listing and review answers

Copy these into App Store Connect. Links: support https://first-due-driver-log-eric.netlify.app/support.html · privacy https://first-due-driver-log-eric.netlify.app/privacy.html

## App information
| Field | Value |
|---|---|
| Name (30 max) | First Due Driver Log |
| Subtitle (30 max) | Duty log & DOT chart |
| Bundle ID | XTL-49885974.com.erictalanoa.FirstDueDriverLog (the ID xtool registered; App Store Connect can't change it after the first upload) |
| SKU | driverlog |
| Primary category | Business |
| Secondary category | Navigation |
| Age rating | 4+ (answer "None" to every question) |
| Price | Free |
| Distribution | Unlisted (request at developer.apple.com/contact/request/unlisted-app once the app is approved, or before submitting) |

## Promotional text (170 max)
Log your day in a few taps and keep a signed DOT-style duty log and short-haul time record. Local days fill themselves in; LD days build step by step.

## Description
Driver Log is the duty log for First Due Movers drivers.

TODAY
• Add a local day in seconds: load and unload cities, clock times and lunch, and the DOT chart is filled in for you.
• See your day the way an officer does: off duty, sleeper, driving and on duty across 24 hours, with totals and the place of every change.

LONG DISTANCE
• Tap what you're doing as you go: Clock in, Start driving, Fuel stop, Lunch, Start unload, Switch drivers, Clock out.
• Each step asks for the time and place; miles are estimated from the places.
• Hours-of-service clocks show what's left of your 11 hours driving, 14-hour window, 30-minute break and 70-hour week.
• Pulled over? Inspection view shows today and the previous 7 days with your details and daily signatures.
• Sign each day when it's done; the app tells you if a day is short-haul or needs a full log, and warns you before you reach 8 log days in 30.

HISTORY
• Every day by month, with LD trips outlined in red.

Your log is private to your account and also on the web. Export every entry as CSV, or delete your account and log at any time.

Driver Log is a personal logbook, not a certified electronic logging device (ELD).

## Keywords (100 max, comma-separated)
duty log,DOT,hours of service,HOS,driver log,logbook,trucking,movers,record of duty status,RODS

## App Privacy (the "nutrition label")
Data used to track you: **No**. For each type below: *Linked to the user: Yes · Used for tracking: No · Purpose: App Functionality*.

| Data type | Why |
|---|---|
| Contact Info → Email Address | the account sign-in |
| Contact Info → Name | the driver's name on the log |
| User Content → Other User Content | the log: times, places, miles, notes; truck number |
| Identifiers → User ID | the account's ID that keeps each driver's log separate |

Not collected: location, contacts, photos, browsing, purchases, diagnostics, usage data.

## Screenshots
6.9-inch iPhone (1320 x 2868), made by CI: the `appstore-*.png` files on the `ios-screenshots` branch (`ios-screenshots-pr` for a pull request). Upload them in this order: LD driving, Today, an LD step, Inspection view, History, the tutorial.

## Export compliance
Uses only standard encryption (HTTPS). `ITSAppUsesNonExemptEncryption` is `NO` in Info.plist, so App Store Connect doesn't ask.

## Sign-in requirements
- Sign in with Apple is offered next to Google sign-in (guideline 4.8).
- Account deletion is in the app: Settings → Delete account (guideline 5.1.1(v)).

## App Review notes (paste into "Notes")
Driver Log is an internal tool for the drivers of First Due Movers, a moving company in Washington State, and is requested as an Unlisted app. Drivers record their duty status and get a DOT-style daily chart and an inspection view; it is not presented as a certified ELD.

Demo account (has sample days, including a two-day long-distance trip):
Email: <reviewer account email>
Password: <reviewer password>

To try it: Today tab → Add entry → Simple day. LD tab → Clock in, then the step buttons; Inspection view at the bottom. History shows LD trips outlined in red. A short tutorial runs on first sign-in (Settings → Show tutorial again).
