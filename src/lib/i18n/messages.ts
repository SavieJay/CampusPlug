/**
 * UI strings. English is the source of truth; every key must exist here.
 * Pidgin (pcm) is optional per key and falls back to English. `{name}` placeholders are interpolated.
 */
export const en = {
  "app.name": "CampusPlug",
  "app.tagline": "Sell on campus without holding stock",

  "nav.home": "Home",
  "nav.dashboard": "Dashboard",
  "nav.account": "Account",
  "nav.signIn": "Sign in",
  "nav.signOut": "Sign out",
  "nav.supplier": "Supplier",
  "nav.reseller": "Reseller",
  "nav.admin": "Admin",

  "common.continue": "Continue",
  "common.loading": "Loading…",
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.tryAgain": "Something went wrong. Please try again.",
  "common.offline": "You're offline. Check your data connection and try again.",

  "login.title": "Sign in or create an account",
  "login.subtitle": "We'll text you a 6-digit code. No password needed.",
  "login.phoneLabel": "Phone number",
  "login.phoneHint": "e.g. 0803 123 4567",
  "login.sendCode": "Send code",
  "login.sendViaWhatsApp": "Send via WhatsApp instead",
  "login.sendViaSms": "Send by SMS instead",
  "login.codeLabel": "Enter the 6-digit code",
  "login.codeSentTo": "We sent a code to {phone}.",
  "login.verify": "Verify and continue",
  "login.resendIn": "Resend code in {seconds}s",
  "login.resend": "Resend code",
  "login.changeNumber": "Change number",
  "login.errors.invalid_phone": "Enter a valid Nigerian phone number.",
  "login.errors.rate_limited": "Too many codes requested. Try again in {seconds}s.",
  "login.errors.send_failed": "We couldn't send the code. Please try again.",
  "login.errors.channel_unavailable": "WhatsApp codes aren't available right now. Use SMS.",
  "login.errors.wrong_code": "That code is not correct. {attempts} attempts left.",
  "login.errors.expired": "That code has expired. Request a new one.",
  "login.errors.too_many_attempts": "Too many wrong attempts. Request a new code.",
  "login.errors.invalid_format": "Enter the 6 digits from the message.",
  "login.errors.suspended": "This account is suspended. Contact support.",

  "onboarding.title": "Set up your account",
  "onboarding.name": "Your name",
  "onboarding.campus": "Your campus",
  "onboarding.chooseCampus": "Choose your campus",
  "onboarding.howWillYouUse": "How will you use CampusPlug?",
  "onboarding.supplier": "I have stock to sell (supplier)",
  "onboarding.supplierHint": "List your products. Resellers share them and you deliver.",
  "onboarding.reseller": "I want to resell and earn (reseller)",
  "onboarding.resellerHint": "Pick products, add your profit, share on WhatsApp. No stock, no upfront money.",
  "onboarding.buyerOnly": "You can skip both if you only want to buy.",
  "onboarding.businessName": "Business name",
  "onboarding.storeName": "Store name",
  "onboarding.storeSlug": "Store link",
  "onboarding.consent": "I have read the privacy notice and agree to CampusPlug processing my data as described.",
  "onboarding.submit": "Finish setup",

  "dashboard.title": "Hi {name}",
  "dashboard.subtitle": "What would you like to do today?",
  "dashboard.becomeSupplier": "Start selling your own stock",
  "dashboard.becomeReseller": "Open a reseller store",
  "dashboard.needRole": "You need to set up {role} first.",

  "store.paused": "This store is on a break. Check back soon.",
  "store.empty": "No products yet. Check back soon.",
  "store.share": "Share my store",

  "account.title": "Your account",
  "account.language": "Language",
  "account.delete": "Delete my account",
  "account.deleteWarning": "This removes your personal data and closes your stores. Order and payment records are kept, without your name or number, because the law requires it.",
  "account.deleteConfirm": "Type DELETE to confirm",

  "pwa.install": "Install app",
  "pwa.offlineTitle": "You're offline",
  "pwa.offlineBody": "This page isn't saved on your phone yet. Reconnect and try again.",
} as const;

export type MessageKey = keyof typeof en;

export const pcm: Partial<Record<MessageKey, string>> = {
  "app.tagline": "Sell for campus without stock",
  "nav.signIn": "Enter",
  "nav.signOut": "Comot",
  "common.continue": "Continue",
  "common.tryAgain": "Wahala dey. Abeg try again.",
  "common.offline": "Data no dey. Check your connection, then try again.",
  "login.title": "Enter or open account",
  "login.subtitle": "We go text you 6-digit code. You no need password.",
  "login.phoneLabel": "Your phone number",
  "login.sendCode": "Send code",
  "login.codeLabel": "Put the 6-digit code",
  "login.codeSentTo": "We don send code go {phone}.",
  "login.verify": "Confirm am",
  "login.errors.wrong_code": "Dat code no correct. {attempts} chance remain.",
  "login.errors.expired": "Dat code don expire. Collect new one.",
  "onboarding.howWillYouUse": "How you wan take use CampusPlug?",
  "onboarding.supplier": "I get market wey I wan sell (supplier)",
  "onboarding.reseller": "I wan resell make I collect profit (reseller)",
  "dashboard.title": "How far, {name}",
  "dashboard.subtitle": "Wetin you wan do today?",
  "store.paused": "Dis store dey rest small. Check back later.",
  "store.empty": "Product never land. Check back later.",
  "store.share": "Share my store",
  "pwa.install": "Put am for phone",
  "pwa.offlineTitle": "Data no dey",
};

export const LOCALES = ["en", "pcm"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_LABELS: Record<Locale, string> = { en: "English", pcm: "Pidgin" };
export const LOCALE_COOKIE = "cp_locale";
