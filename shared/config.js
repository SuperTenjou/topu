// ============================================================
//  3yo Topu: settings you fill in once (see README step 4)
// ============================================================
// These values are safe to be public (they are on GitHub Pages anyway).
// Never put the service role key or the VAPID private key here.

export const CONFIG = {
  // Supabase > Project Settings > API (Data API)
  SUPABASE_URL: "https://uijjxqvhvcaiwdcqkwus.supabase.co/rest/v1/",
  SUPABASE_KEY: "sb_publishable_hePLZGLEKENEc24fa-H83A_km4k6mIx",

  // From: node tools/generate-vapid-keys.mjs  (the first line it prints)
  VAPID_PUBLIC_KEY: "BIxMsZauwddDAil9IXNvxfNb-_p-RhqVcQJTvGmT3AIgcZl3xU14Qzy7h1I9_OJhYvpFBxh645Xl7ZrSuzVsBDE",

  APP_NAME: "3yo Topu",
  HER_NAME: "Zarifah",
  HIS_NAME: "Efey",

  // Her usual cycle, used until she has logged 3 or more cycles.
  CYCLE_MIN: 23,
  CYCLE_MAX: 27,
  CYCLE_TYPICAL: 25,
  PERIOD_LENGTH: 5,

  // Shown once, the first time she opens the app. Write it yourself.
  WELCOME_MESSAGE:
    
  "\u201CLove is not love which alters when it alteration finds.\u201D\nShakespeare\n\nZarifah, the miles between us change many things, but never this. I made this little place just for you: somewhere to keep track of your days, and to find a note from me whenever you need one.\n\nTake care of yourself here. I'll be taking care of you from afar, until the day I can do it in person again.\n\nYours, always,\nEfey",
};
